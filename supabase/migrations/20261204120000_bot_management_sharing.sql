-- Summaries use the same observations as paper activity and remain scoped by RLS.
create function public.paper_return_snapshot(p_bot_id text, p_run_id uuid, p_through_sequence integer default null)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'revisionNumber', run.revision_number,
    'points', jsonb_agg(jsonb_build_array(sample.observed_at, sample.return_percent, sample.sequence) order by sample.sequence)
  )
  from public.paper_runs as run
  cross join lateral (
    select activity.observed_at, activity.return_percent, activity.sequence
    from public.paper_activity as activity
    where activity.user_id = run.user_id and activity.bot_id = run.bot_id and activity.run_id = run.id
      and (p_through_sequence is null or activity.sequence <= p_through_sequence)
    order by activity.sequence desc
    limit 32
  ) as sample
  where run.user_id = (select auth.uid()) and run.bot_id = p_bot_id and run.id = p_run_id
  group by run.revision_number;
$$;

create function public.bot_paper_summaries()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'deployedCount', count(*) filter (where deployment.status = 'live'),
    'bots', coalesce(jsonb_object_agg(deployment.bot_id, jsonb_build_object(
      'deployed', deployment.status = 'live',
      'runId', deployment.run_id,
      'returns', public.paper_return_snapshot(deployment.bot_id, deployment.run_id)
    )), '{}'::jsonb)
  )
  from public.bot_deployments as deployment
  where deployment.user_id = (select auth.uid());
$$;

alter table public.feed_posts add column paper_return jsonb;

-- Only the database can populate the public returns attachment.
revoke insert on public.feed_posts from authenticated;
grant insert (user_id, author_name, body, market_id, strategy, repost_of, original_author_name)
  on public.feed_posts to authenticated;

create function public.copy_feed_paper_return()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.repost_of is not null then
    select post.paper_return into new.paper_return from public.feed_posts as post where post.id = new.repost_of;
  end if;
  return new;
end;
$$;

create trigger copy_feed_paper_return before insert on public.feed_posts
  for each row execute function public.copy_feed_paper_return();

create function public.publish_feed_bot_with_returns(
  p_author_name text, p_body text, p_bot_id text, p_revision_number integer, p_run_id uuid, p_through_sequence integer
)
returns public.feed_posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  saved_bot jsonb;
  saved_revision jsonb;
  snapshot jsonb;
  post public.feed_posts;
begin
  if account_id is null then
    raise exception 'Sign in to post to the Feed.' using errcode = '42501';
  end if;

  select bot.value into saved_bot
  from public.bot_workspaces as workspace
  cross join lateral jsonb_array_elements(workspace.workspace -> 'bots') as bot
  where workspace.user_id = account_id and bot.value ->> 'id' = p_bot_id;

  saved_revision := saved_bot -> 'revisions' -> -1;
  snapshot := public.paper_return_snapshot(p_bot_id, p_run_id, p_through_sequence);
  if p_revision_number is null or p_through_sequence is null
    or saved_revision ->> 'number' is distinct from p_revision_number::text
    or snapshot ->> 'revisionNumber' is distinct from p_revision_number::text
    or snapshot -> 'points' -> -1 ->> 2 is distinct from p_through_sequence::text then
    raise exception 'These paper returns are unavailable for the latest saved revision.' using errcode = '22023';
  end if;

  insert into public.feed_posts (user_id, author_name, body, market_id, strategy, paper_return)
    values (account_id, btrim(p_author_name), btrim(p_body), saved_bot ->> 'suggestedMarketId', saved_revision -> 'strategy', snapshot)
    returning * into post;
  return post;
end;
$$;

revoke all on function public.paper_return_snapshot(text, uuid, integer), public.bot_paper_summaries(),
  public.copy_feed_paper_return(), public.publish_feed_bot_with_returns(text, text, text, integer, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.paper_return_snapshot(text, uuid, integer), public.bot_paper_summaries(),
  public.publish_feed_bot_with_returns(text, text, text, integer, uuid, integer) to authenticated;
