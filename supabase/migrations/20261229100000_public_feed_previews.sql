alter table public.feed_posts
  add column public_preview boolean not null default false,
  add constraint public_preview_original_post check (not public_preview or repost_of is null);

create function public.set_feed_public_preview(p_post_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('public');
  update public.feed_posts
  set public_preview = p_enabled
  where id = p_post_id and user_id = (select auth.uid()) and repost_of is null
    and (select public.has_workspace_access());
  if not found then
    raise exception 'Only the original author can change this post’s public link.' using errcode = '42501';
  end if;
end;
$$;

-- Use the same publication row as the signed-in Feed. Deleting the post or
-- disabling its link removes the preview without touching any other Feed access.
create function public.read_feed_public_preview(p_post_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', post.id,
    'authorName', post.author_name,
    'body', post.body,
    'marketId', post.market_id,
    'strategy', post.strategy,
    'revisionNumber', post.revision_number,
    'kalshiTarget', post.kalshi_target,
    'paperReturn', post.paper_return,
    'followUp', case when post.follow_up is not null
      and public.valid_strategy(post.follow_up -> 'originalStrategy') then
        jsonb_build_object(
          'sourceCreator', post.follow_up ->> 'sourceCreator',
          'originalStrategy', post.follow_up -> 'originalStrategy'
        ) || case when diskari_private.valid_feed_replay(post.follow_up -> 'replay')
          then jsonb_build_object('replay', post.follow_up -> 'replay') else '{}'::jsonb end
    end
  )
  from public.feed_posts as post
  where post.id = p_post_id and post.public_preview and post.repost_of is null
    and (select public.trading_profile()) = 'public'
    and public.valid_strategy(post.strategy);
$$;

revoke all on function public.set_feed_public_preview(uuid, boolean), public.read_feed_public_preview(uuid)
  from public, anon, authenticated;
grant execute on function public.set_feed_public_preview(uuid, boolean) to authenticated;
grant execute on function public.read_feed_public_preview(uuid) to anon, authenticated;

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
