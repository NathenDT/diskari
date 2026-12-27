alter table public.feed_posts
  add column revision_number integer check (revision_number > 0),
  add column kalshi_target jsonb,
  add column source_post_id uuid;

-- Original posts are created by the publication RPC. Reposts still use the
-- account's normal insert policy, with the attachment filled by the trigger.
alter policy "Accounts can post to the feed" on public.feed_posts
  with check ((select auth.uid()) = user_id and repost_of is not null);

drop trigger copy_feed_paper_return on public.feed_posts;
drop function public.copy_feed_paper_return();

create function public.copy_feed_snapshot()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  original public.feed_posts;
begin
  select post.* into original
  from public.feed_posts as requested
  join public.feed_posts as post on post.id = coalesce(requested.repost_of, requested.id)
  where requested.id = new.repost_of and post.repost_of is null;
  if not found then
    raise exception 'The original post is unavailable.' using errcode = '22023';
  end if;

  new.repost_of := original.id;
  new.original_author_name := original.author_name;
  new.body := original.body;
  new.market_id := original.market_id;
  new.strategy := original.strategy;
  new.revision_number := original.revision_number;
  new.kalshi_target := original.kalshi_target;
  new.source_post_id := original.source_post_id;
  new.paper_return := original.paper_return;
  return new;
end;
$$;

create trigger copy_feed_snapshot before insert on public.feed_posts
  for each row when (new.repost_of is not null) execute function public.copy_feed_snapshot();

create function public.publish_feed_bot(
  p_author_name text, p_body text, p_bot_id text, p_revision_number integer,
  p_run_id uuid default null, p_through_sequence integer default null
)
returns public.feed_posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  saved record;
  returns_snapshot jsonb;
  post public.feed_posts;
begin
  if account_id is null then
    raise exception 'Sign in to post to the Feed.' using errcode = '42501';
  end if;

  select revision.number, revision.strategy, bot.suggested_market_id,
    case when revision.kalshi_kind is not null then jsonb_build_object(
      'kind', revision.kalshi_kind, 'ticker', revision.kalshi_ticker, 'title', revision.kalshi_title
    ) end as target,
    coalesce(source.repost_of, source.id, attribution.post_id) as source_post_id
  into saved
  from public.bots as bot
  join lateral (
    select item.number, item.strategy, item.kalshi_kind, item.kalshi_ticker, item.kalshi_title
    from public.bot_revisions as item
    where item.user_id = bot.user_id and item.bot_id = bot.id
    order by item.number desc
    limit 1
  ) as revision on true
  cross join lateral (
    select case when bot.source_example_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      then bot.source_example_id::uuid end as post_id
  ) as attribution
  left join public.feed_posts as source on source.id = attribution.post_id
  where bot.user_id = account_id and bot.id = p_bot_id;

  if not found or saved.number is distinct from p_revision_number then
    raise exception 'Sync the latest saved strategy before posting.' using errcode = '22023';
  end if;

  if p_run_id is not null or p_through_sequence is not null then
    returns_snapshot := public.paper_return_snapshot(p_bot_id, p_run_id, p_through_sequence);
    if p_run_id is null or p_through_sequence is null
      or returns_snapshot ->> 'revisionNumber' is distinct from saved.number::text
      or returns_snapshot -> 'points' -> -1 ->> 2 is distinct from p_through_sequence::text then
      raise exception 'These paper returns are unavailable for the latest saved revision.' using errcode = '22023';
    end if;
  end if;

  insert into public.feed_posts (
    user_id, author_name, body, market_id, strategy, revision_number, kalshi_target, source_post_id, paper_return
  ) values (
    account_id, btrim(p_author_name), btrim(p_body), saved.suggested_market_id, saved.strategy,
    saved.number, saved.target, saved.source_post_id, returns_snapshot
  ) returning * into post;
  return post;
end;
$$;

-- Keep the returns entry point used by clients released before this migration.
create or replace function public.publish_feed_bot_with_returns(
  p_author_name text, p_body text, p_bot_id text, p_revision_number integer, p_run_id uuid, p_through_sequence integer
)
returns public.feed_posts
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_run_id is null or p_through_sequence is null then
    raise exception 'These paper returns are unavailable for the latest saved revision.' using errcode = '22023';
  end if;
  return public.publish_feed_bot(p_author_name, p_body, p_bot_id, p_revision_number, p_run_id, p_through_sequence);
end;
$$;

revoke all on function public.copy_feed_snapshot(), public.publish_feed_bot(text, text, text, integer, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.publish_feed_bot(text, text, text, integer, uuid, integer) to authenticated;

-- All feed pages hydrate through this function. Read canonical attachments
-- for older reposts as well as those inserted by the new trigger.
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
