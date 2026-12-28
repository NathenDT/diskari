alter table public.feed_posts
  add column follow_up jsonb,
  drop constraint feed_post_body,
  add constraint feed_post_body check (
    char_length(body) <= 500 and (char_length(body) > 0 or follow_up is not null)
  );

create or replace function public.copy_feed_snapshot()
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
  new.follow_up := original.follow_up;
  return new;
end;
$$;

-- Only the replay recipe is stored. Both clients reproduce the results from the
-- saved strategies and the same version of Diskari's built-in fixture quotes.
create function diskari_private.valid_feed_replay(p_replay jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  first_quote bigint;
  from_ms numeric;
  to_ms numeric;
  cash numeric;
  fee numeric;
begin
  if jsonb_typeof(p_replay) is distinct from 'object'
    or (p_replay - array['dataset', 'marketId', 'from', 'to', 'cash', 'fee']) <> '{}'::jsonb
    or p_replay ->> 'dataset' is distinct from 'sample-v1'
    or jsonb_typeof(p_replay -> 'from') is distinct from 'number'
    or jsonb_typeof(p_replay -> 'to') is distinct from 'number'
    or jsonb_typeof(p_replay -> 'cash') is distinct from 'number'
    or jsonb_typeof(p_replay -> 'fee') is distinct from 'number' then
    return false;
  end if;

  -- Match the first quote and one-minute cadence of builtInMarketsV1.
  first_quote := 1000 * extract(epoch from case p_replay ->> 'marketId'
    when 'rate-decision' then timestamptz '2025-03-19 18:00:00+00'
    when 'nyc-high' then timestamptz '2025-06-11 19:00:00+00'
    when 'game-total' then timestamptz '2025-05-04 00:00:00+00'
  end);
  from_ms := (p_replay ->> 'from')::numeric;
  to_ms := (p_replay ->> 'to')::numeric;
  cash := (p_replay ->> 'cash')::numeric;
  fee := (p_replay ->> 'fee')::numeric;

  return first_quote is not null
    and from_ms = trunc(from_ms) and from_ms >= -8640000000000000
    and to_ms = trunc(to_ms) and to_ms <= 8640000000000000 and from_ms < to_ms
    and cash = trunc(cash) and cash between 1 and 10000000000
    and fee = trunc(fee) and fee between 0 and 10000
    and exists (
      select 1 from generate_series(0, 120) as minute
      where first_quote + minute * 60000 between from_ms and to_ms
    );
end;
$$;

create function public.publish_feed_comparison(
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
  account_id uuid := (select auth.uid());
  saved record;
  follow_up jsonb;
  returns_snapshot jsonb;
  post public.feed_posts;
begin
  if account_id is null then
    raise exception 'Sign in to post to the Feed.' using errcode = '42501';
  end if;

  select tested.strategy, bot.suggested_market_id,
    case when tested.kalshi_kind is not null then jsonb_build_object(
      'kind', tested.kalshi_kind, 'ticker', tested.kalshi_ticker, 'title', tested.kalshi_title
    ) end as target,
    coalesce(source.id, attribution.post_id) as source_post_id,
    coalesce(nullif(btrim(source.author_name), ''), nullif(btrim(bot.source_creator), '')) as source_creator,
    jsonb_build_object('agent', null) || original.strategy as original_strategy,
    jsonb_build_object('agent', null) || source.strategy as source_strategy
  into saved
  from public.bots as bot
  join public.bot_revisions as tested
    on (tested.user_id, tested.bot_id, tested.number) = (bot.user_id, bot.id, p_revision_number)
  join public.bot_revisions as original
    on (original.user_id, original.bot_id, original.number) = (bot.user_id, bot.id, 1)
  cross join lateral (
    select case when bot.source_example_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      then bot.source_example_id::uuid end as post_id
  ) as attribution
  left join public.feed_posts as requested on requested.id = attribution.post_id
  left join public.feed_posts as source on source.id = coalesce(requested.repost_of, requested.id)
  where bot.user_id = account_id and bot.id = p_bot_id and bot.source_example_id = p_source_id;

  if not found
    or saved.source_creator is null
    or (jsonb_build_object('agent', null) || saved.strategy) is distinct from p_tested_strategy
    or saved.original_strategy is distinct from p_original_strategy
    or (saved.source_strategy is not null and saved.source_strategy is distinct from saved.original_strategy) then
    raise exception 'Sync the tested revision and rerun the comparison before posting.' using errcode = '22023';
  end if;

  follow_up := jsonb_build_object('sourceCreator', saved.source_creator, 'originalStrategy', saved.original_strategy);
  if p_replay is not null then
    if not diskari_private.valid_feed_replay(p_replay) then
      raise exception 'Choose a valid replay on Diskari’s built-in data.' using errcode = '22023';
    end if;
    follow_up := follow_up || jsonb_build_object('replay', p_replay);
  end if;

  if p_run_id is not null or p_through_sequence is not null then
    returns_snapshot := public.paper_return_snapshot(p_bot_id, p_run_id, p_through_sequence);
    if p_run_id is null or p_through_sequence is null
      or returns_snapshot ->> 'revisionNumber' is distinct from p_revision_number::text
      or returns_snapshot -> 'points' -> -1 ->> 2 is distinct from p_through_sequence::text
      or not exists (
        select 1 from public.paper_runs as run
        where run.id = p_run_id and run.user_id = account_id and run.bot_id = p_bot_id
          and (jsonb_build_object('agent', null) || run.strategy) = p_tested_strategy
      ) then
      raise exception 'These paper returns are unavailable for the tested revision.' using errcode = '22023';
    end if;
  end if;

  insert into public.feed_posts (
    user_id, author_name, body, market_id, strategy, revision_number, kalshi_target, source_post_id, paper_return, follow_up
  ) values (
    account_id, btrim(p_author_name), btrim(p_body), saved.suggested_market_id, saved.strategy,
    p_revision_number, saved.target, saved.source_post_id, returns_snapshot, follow_up
  ) returning * into post;
  return post;
end;
$$;

revoke all on function diskari_private.valid_feed_replay(jsonb),
  public.publish_feed_comparison(text, text, text, integer, text, jsonb, jsonb, jsonb, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.publish_feed_comparison(text, text, text, integer, text, jsonb, jsonb, jsonb, uuid, integer)
  to authenticated;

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
