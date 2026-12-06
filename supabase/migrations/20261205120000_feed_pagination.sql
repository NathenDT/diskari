-- Paged feed reads. Older clients keep selecting feed_posts, feed_likes, and feed_comments.

create index feed_posts_cursor_idx on public.feed_posts (created_at desc, id desc);

create index feed_posts_originals_cursor_idx on public.feed_posts (created_at desc, id desc)
  where repost_of is null;

create index feed_comments_cursor_idx on public.feed_comments (post_id, created_at desc, id desc);

-- Hydrates at most 20 posts in the requested order and skips ids that no longer exist.
create function public.feed_posts_by_ids(p_ids uuid[])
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
      'market_id', post.market_id,
      'strategy', post.strategy,
      'created_at', post.created_at,
      'repost_of', post.repost_of,
      'original_author_name', post.original_author_name,
      'paper_return', post.paper_return,
      'like_count', counts.like_count,
      'liked', counts.liked,
      'repost_count', counts.repost_count,
      'reply_count', counts.reply_count,
      'viewer_repost_id', counts.viewer_repost_id
    ) order by requested.ordinality)
    from unnest(coalesce(p_ids, '{}'::uuid[])) with ordinality as requested(id, ordinality)
    join public.feed_posts as post on post.id = requested.id
    cross join lateral (
      select
        (select count(*) from public.feed_likes as reaction where reaction.post_id = source.id) as like_count,
        exists (
          select 1 from public.feed_likes as reaction
          where reaction.post_id = source.id and reaction.user_id = account_id
        ) as liked,
        (select count(*) from public.feed_posts as repost where repost.repost_of = source.id) as repost_count,
        (select count(*) from public.feed_comments as reply where reply.post_id = source.id) as reply_count,
        (
          select repost.id from public.feed_posts as repost
          where repost.repost_of = source.id and repost.user_id = account_id
        ) as viewer_repost_id
      from (select coalesce(post.repost_of, post.id) as id) as source
    ) as counts
    where requested.ordinality <= 20
  ), '[]'::jsonb));
end;
$$;

create function public.feed_latest_page(p_before_created_at timestamptz default null, p_before_id uuid default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  probed uuid[];
  page_ids uuid[];
  has_more boolean;
  cursor_created_at timestamptz;
  cursor_id uuid;
begin
  if account_id is null then
    raise exception 'Sign in to read the Feed.' using errcode = '42501';
  end if;
  if (p_before_created_at is null) <> (p_before_id is null) then
    raise exception 'A feed cursor needs both a time and a post.' using errcode = '22023';
  end if;

  select coalesce(array_agg(picked.id order by picked.created_at desc, picked.id desc), '{}'::uuid[])
  into probed
  from (
    select post.id, post.created_at
    from public.feed_posts as post
    where p_before_created_at is null
      or post.created_at < p_before_created_at
      or (post.created_at = p_before_created_at and post.id < p_before_id)
    order by post.created_at desc, post.id desc
    limit 21
  ) as picked;

  has_more := cardinality(probed) > 20;
  page_ids := case
    when cardinality(probed) = 0 then '{}'::uuid[]
    else probed[1:least(20, cardinality(probed))]
  end;

  if cardinality(page_ids) > 0 then
    select post.created_at, post.id into cursor_created_at, cursor_id
    from public.feed_posts as post
    where post.id = page_ids[cardinality(page_ids)];
  end if;

  return jsonb_build_object(
    'posts', public.feed_posts_by_ids(page_ids) -> 'posts',
    'has_more', has_more,
    'cursor', case
      when cursor_id is null then null
      else jsonb_build_object('created_at', cursor_created_at, 'id', cursor_id)
    end
  );
end;
$$;

create function public.feed_recommendations()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  ranked uuid[];
  remaining uuid[];
begin
  if account_id is null then
    raise exception 'Sign in to read the Feed.' using errcode = '42501';
  end if;

  with candidates as (
    select post.id, post.created_at
    from public.feed_posts as post
    where post.repost_of is null
      and post.created_at >= now() - interval '14 days'
    order by post.created_at desc, post.id desc
    limit 500
  ),
  scored as (
    select
      candidate.id,
      candidate.created_at,
      (
        1
        + coalesce(likes.like_count, 0)
        + 2 * coalesce(replies.reply_count, 0)
        + 2 * coalesce(reposts.repost_count, 0)
      )::numeric
      / (24 + greatest(extract(epoch from (now() - candidate.created_at)) / 3600.0, 0)) as score
    from candidates as candidate
    left join (
      select reaction.post_id, count(*) as like_count
      from public.feed_likes as reaction
      where reaction.post_id in (select id from candidates)
      group by reaction.post_id
    ) as likes on likes.post_id = candidate.id
    left join (
      select reply.post_id, count(*) as reply_count
      from public.feed_comments as reply
      where reply.post_id in (select id from candidates)
      group by reply.post_id
    ) as replies on replies.post_id = candidate.id
    left join (
      select repost.repost_of as post_id, count(*) as repost_count
      from public.feed_posts as repost
      where repost.repost_of in (select id from candidates)
      group by repost.repost_of
    ) as reposts on reposts.post_id = candidate.id
  )
  select coalesce(array_agg(numbered.id order by numbered.ordinality), '{}'::uuid[])
  into ranked
  from (
    select
      scored.id,
      row_number() over (order by scored.score desc, scored.created_at desc, scored.id desc) as ordinality
    from scored
  ) as numbered
  where numbered.ordinality <= 100;

  if cardinality(ranked) = 0 then
    select coalesce(array_agg(older.id order by older.created_at desc, older.id desc), '{}'::uuid[])
    into ranked
    from (
      select post.id, post.created_at
      from public.feed_posts as post
      where post.repost_of is null
        and post.created_at < now() - interval '14 days'
      order by post.created_at desc, post.id desc
      limit 100
    ) as older;
  end if;

  remaining := case
    when cardinality(ranked) > 20 then ranked[21:cardinality(ranked)]
    else '{}'::uuid[]
  end;

  return jsonb_build_object(
    'posts', public.feed_posts_by_ids(case
      when cardinality(ranked) = 0 then '{}'::uuid[]
      else ranked[1:least(20, cardinality(ranked))]
    end) -> 'posts',
    'ids', to_jsonb(remaining)
  );
end;
$$;

create function public.feed_reply_page(
  p_post_id uuid,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  replies jsonb;
  has_more boolean;
begin
  if account_id is null then
    raise exception 'Sign in to read the Feed.' using errcode = '42501';
  end if;
  if p_post_id is null then
    raise exception 'A reply page needs a post.' using errcode = '22023';
  end if;
  if (p_before_created_at is null) <> (p_before_id is null) then
    raise exception 'A reply cursor needs both a time and a reply.' using errcode = '22023';
  end if;

  with matched as (
    select reply.id, reply.post_id, reply.user_id, reply.author_name, reply.body, reply.created_at
    from public.feed_comments as reply
    where reply.post_id = p_post_id
      and (
        p_before_created_at is null
        or reply.created_at < p_before_created_at
        or (reply.created_at = p_before_created_at and reply.id < p_before_id)
      )
    order by reply.created_at desc, reply.id desc
    limit 21
  ),
  probed as (
    select matched.*, row_number() over (order by matched.created_at desc, matched.id desc) as ordinality
    from matched
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'id', probed.id,
      'post_id', probed.post_id,
      'user_id', probed.user_id,
      'author_name', probed.author_name,
      'body', probed.body,
      'created_at', probed.created_at
    ) order by probed.created_at asc, probed.id asc) filter (where probed.ordinality <= 20), '[]'::jsonb),
    coalesce(bool_or(probed.ordinality = 21), false)
  into replies, has_more
  from probed;

  return jsonb_build_object('replies', replies, 'has_more', has_more);
end;
$$;

revoke all on function
  public.feed_posts_by_ids(uuid[]),
  public.feed_latest_page(timestamptz, uuid),
  public.feed_recommendations(),
  public.feed_reply_page(uuid, timestamptz, uuid)
  from public, anon, authenticated;

grant execute on function
  public.feed_posts_by_ids(uuid[]),
  public.feed_latest_page(timestamptz, uuid),
  public.feed_recommendations(),
  public.feed_reply_page(uuid, timestamptz, uuid)
  to authenticated;
