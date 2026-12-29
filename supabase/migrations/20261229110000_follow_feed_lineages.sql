alter table public.feed_posts add column lineage_id uuid;
alter table public.bots add column published_lineage_id uuid;

-- Use the publishing bot recorded for reply suggestions. For older snapshots,
-- match saved revisions only when they identify a single bot.
create temporary table feed_post_bot_matches as
select link.post_id, link.bot_id from diskari_private.feed_post_bots as link
union all
select post.id as post_id, min(bot.id) as bot_id
from public.feed_posts as post
join public.bot_revisions as revision on revision.user_id = post.user_id
  and (post.revision_number is null or revision.number = post.revision_number)
  and (jsonb_build_object('agent', null) || revision.strategy) = (jsonb_build_object('agent', null) || post.strategy)
  and revision.saved_at <= extract(epoch from post.created_at) * 1000
  and post.kalshi_target is not distinct from case when revision.kalshi_kind is not null then jsonb_build_object(
    'kind', revision.kalshi_kind, 'ticker', revision.kalshi_ticker, 'title', revision.kalshi_title
  ) end
join public.bots as bot on (bot.user_id, bot.id) = (revision.user_id, revision.bot_id)
  and bot.suggested_market_id = post.market_id
  and (post.revision_number is null or post.source_post_id::text is not distinct from bot.source_example_id)
where post.repost_of is null
  and not exists (select 1 from diskari_private.feed_post_bots as link where link.post_id = post.id)
group by post.id
having count(distinct bot.id) = 1;

-- Attribution connects forks to their source. Repeated publications of a
-- matched bot use its first post when they have no source of their own.
with recursive links as (
  select post.id, coalesce(source.repost_of, post.source_post_id, nullif(first_value(post.id) over (
    partition by post.user_id, matched.bot_id, case when matched.bot_id is null then post.id end
    order by post.created_at, post.id
  ), post.id)) as parent_id
  from public.feed_posts as post
  left join feed_post_bot_matches as matched on matched.post_id = post.id
  left join public.feed_posts as source on source.id = post.source_post_id
  where post.repost_of is null
), lineages as (
  select link.id, coalesce(link.parent_id, link.id) as lineage_id
  from links as link
  where not exists (select 1 from links as parent where parent.id = link.parent_id)
  union all
  select child.id, parent.lineage_id
  from links as child join lineages as parent on child.parent_id = parent.id
)
update public.feed_posts as post
set lineage_id = coalesce(lineages.lineage_id, link.id)
from links as link left join lineages on lineages.id = link.id
where post.id = link.id;

update public.bots as bot
set published_lineage_id = first_post.lineage_id
from (
  select distinct on (post.user_id, matched.bot_id) post.user_id, matched.bot_id, post.lineage_id
  from feed_post_bot_matches as matched join public.feed_posts as post on post.id = matched.post_id
  order by post.user_id, matched.bot_id, post.created_at, post.id
) as first_post
where (bot.user_id, bot.id) = (first_post.user_id, first_post.bot_id);

drop table feed_post_bot_matches;

alter table public.feed_posts add constraint feed_original_has_lineage
  check ((repost_of is null) = (lineage_id is not null));

create index feed_posts_lineage_cursor_idx on public.feed_posts (lineage_id, created_at desc, id desc)
  where repost_of is null;

-- Keep the lineage of removed source posts so existing copies can still
-- publish into it. Only the opaque IDs survive deletion.
create table diskari_private.removed_feed_post_lineages (
  post_id uuid primary key,
  lineage_id uuid not null
);

create function diskari_private.remember_removed_feed_lineage()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into diskari_private.removed_feed_post_lineages (post_id, lineage_id)
  values (old.id, old.lineage_id)
  on conflict (post_id) do nothing;
  return old;
end;
$$;

create trigger remember_removed_feed_lineage after delete on public.feed_posts
  for each row when (old.repost_of is null) execute function diskari_private.remember_removed_feed_lineage();

-- A lineage is assigned only on publication. Concurrent publications of the
-- same saved bot all use the ID chosen by the first one.
create function diskari_private.assign_published_feed_lineage(p_post public.feed_posts, p_bot_id text)
returns public.feed_posts language plpgsql set search_path = ''
as $$
declare
  lineage uuid;
begin
  update public.bots as bot
  set published_lineage_id = coalesce(
    (select original.lineage_id
      from public.feed_posts as post
      join public.feed_posts as original on original.id = coalesce(post.repost_of, post.id)
      where post.id = p_post.source_post_id),
    (select removed.lineage_id from diskari_private.removed_feed_post_lineages as removed
      where removed.post_id = p_post.source_post_id),
    p_post.lineage_id
  )
  where (bot.user_id, bot.id) = (p_post.user_id, p_bot_id) and bot.published_lineage_id is null
  returning bot.published_lineage_id into lineage;

  if lineage is null then
    select bot.published_lineage_id into lineage
    from public.bots as bot where (bot.user_id, bot.id) = (p_post.user_id, p_bot_id);
  end if;
  if p_post.lineage_id is distinct from lineage then
    update public.feed_posts as post set lineage_id = lineage where post.id = p_post.id
    returning post.* into p_post;
  end if;
  return p_post;
end;
$$;

-- Preserve lineage on server-created original posts that have no saved bot.
create function diskari_private.default_feed_lineage()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.lineage_id := coalesce(new.lineage_id, new.id);
  return new;
end;
$$;

create trigger default_feed_lineage before insert on public.feed_posts
  for each row when (new.repost_of is null) execute function diskari_private.default_feed_lineage();

revoke all on table diskari_private.removed_feed_post_lineages from public, anon, authenticated;
revoke all on function diskari_private.remember_removed_feed_lineage(),
  diskari_private.assign_published_feed_lineage(public.feed_posts, text), diskari_private.default_feed_lineage()
  from public, anon, authenticated;

create or replace function public.publish_feed_bot(
  p_author_name text, p_body text, p_bot_id text, p_revision_number integer,
  p_run_id uuid default null, p_through_sequence integer default null
)
returns public.feed_posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  post public.feed_posts;
begin
  post := diskari_private.publish_feed_bot(p_author_name, p_body, p_bot_id, p_revision_number, p_run_id, p_through_sequence);
  insert into diskari_private.feed_post_bots (post_id, user_id, bot_id) values (post.id, post.user_id, p_bot_id);
  return diskari_private.assign_published_feed_lineage(post, p_bot_id);
end;
$$;

create or replace function public.publish_feed_comparison(
  p_author_name text, p_body text, p_bot_id text, p_revision_number integer,
  p_source_id text, p_tested_strategy jsonb, p_original_strategy jsonb,
  p_replay jsonb default null, p_run_id uuid default null, p_through_sequence integer default null
)
returns public.feed_posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  post public.feed_posts;
begin
  post := diskari_private.publish_feed_comparison(p_author_name, p_body, p_bot_id, p_revision_number,
    p_source_id, p_tested_strategy, p_original_strategy, p_replay, p_run_id, p_through_sequence);
  insert into diskari_private.feed_post_bots (post_id, user_id, bot_id) values (post.id, post.user_id, p_bot_id);
  return diskari_private.assign_published_feed_lineage(post, p_bot_id);
end;
$$;

create table public.feed_follows (
  user_id uuid not null references auth.users(id) on delete cascade,
  lineage_id uuid not null,
  primary key (user_id, lineage_id)
);

alter table public.feed_follows enable row level security;
revoke all on table public.feed_follows from public, anon, authenticated;
grant select, insert, delete on table public.feed_follows to authenticated;

create policy "Accounts can read their follows" on public.feed_follows for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Accounts can follow visible lineages" on public.feed_follows for insert to authenticated
  with check ((select auth.uid()) = user_id and exists (
    select 1 from public.feed_posts as post
    where post.lineage_id = feed_follows.lineage_id and post.repost_of is null
  ));

create policy "Accounts can remove their follows" on public.feed_follows for delete to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.feed_posts_by_ids(p_ids uuid[])
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
begin
  if account_id is null then
    raise exception 'Sign in to read the Feed.' using errcode = '42501';
  end if;

  return jsonb_build_object('posts', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', post.id,
      'user_id', post.user_id,
      'author_name', post.author_name,
      'body', post.body,
      'market_id', snapshot.market_id,
      'strategy', snapshot.strategy,
      'created_at', post.created_at,
      'repost_of', post.repost_of,
      'original_author_name', case when post.repost_of is not null then snapshot.author_name end,
      'paper_return', snapshot.paper_return,
      'revision_number', snapshot.revision_number,
      'kalshi_target', snapshot.kalshi_target,
      'source_post_id', snapshot.source_post_id,
      'source_available', exists (select 1 from public.feed_posts as source where source.id = snapshot.source_post_id),
      'follow_up', snapshot.follow_up,
      'public_preview', snapshot.public_preview,
      'lineage_id', snapshot.lineage_id,
      'viewer_following', exists (
        select 1 from public.feed_follows as follow
        where follow.user_id = account_id and follow.lineage_id = snapshot.lineage_id
      ),
      'like_count', counts.like_count,
      'liked', counts.liked,
      'repost_count', counts.repost_count,
      'reply_count', counts.reply_count,
      'viewer_repost_id', counts.viewer_repost_id
    ) order by requested.ordinality)
    from unnest(coalesce(p_ids, '{}'::uuid[])) with ordinality as requested(id, ordinality)
    join public.feed_posts as post on post.id = requested.id
    join public.feed_posts as snapshot on snapshot.id = coalesce(post.repost_of, post.id)
    cross join lateral (
      select
        (select count(*) from public.feed_likes as reaction where reaction.post_id = snapshot.id) as like_count,
        exists (
          select 1 from public.feed_likes as reaction
          where reaction.post_id = snapshot.id and reaction.user_id = account_id
        ) as liked,
        (select count(*) from public.feed_posts as repost where repost.repost_of = snapshot.id) as repost_count,
        (select count(*) from public.feed_comments as reply where reply.post_id = snapshot.id) as reply_count,
        (
          select repost.id from public.feed_posts as repost
          where repost.repost_of = snapshot.id and repost.user_id = account_id
        ) as viewer_repost_id
    ) as counts
    where requested.ordinality <= 20
  ), '[]'::jsonb));
end;
$$;

create function public.feed_following_page(p_before_created_at timestamptz default null, p_before_id uuid default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  probed uuid[];
  cursor_created_at timestamptz;
  cursor_id uuid;
begin
  if account_id is null then
    raise exception 'Sign in to read the Feed.' using errcode = '42501';
  end if;
  if (p_before_created_at is null) <> (p_before_id is null) then
    raise exception 'A feed cursor needs both a time and a post.' using errcode = '22023';
  end if;

  select array_agg(picked.id order by picked.created_at desc, picked.id desc)
  into probed
  from (
    select post.id, post.created_at
    from public.feed_follows as follow
    join public.feed_posts as post on post.lineage_id = follow.lineage_id
    where follow.user_id = account_id and post.repost_of is null
      and (p_before_created_at is null or (post.created_at, post.id) < (p_before_created_at, p_before_id))
    order by post.created_at desc, post.id desc
    limit 21
  ) as picked;

  select post.created_at, post.id into cursor_created_at, cursor_id
  from public.feed_posts as post
  where post.id = probed[least(20, cardinality(probed))];

  return jsonb_build_object(
    'posts', public.feed_posts_by_ids(probed[1:20]) -> 'posts',
    'has_more', coalesce(cardinality(probed) > 20, false),
    'cursor', case when cursor_id is not null then jsonb_build_object('created_at', cursor_created_at, 'id', cursor_id) end
  );
end;
$$;

revoke all on function public.feed_following_page(timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.feed_following_page(timestamptz, uuid) to authenticated;
