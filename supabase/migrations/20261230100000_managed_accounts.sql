-- Keep the existing signed-in RPCs and give the delegated path the same account-specific rules.

create function diskari_private.has_workspace_access_for(account_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from diskari_private.account_plans
    where user_id = account_id
      and (role = 'admin' or active_plan is not null or trial_ends_at > statement_timestamp())
  );
$$;

create or replace function public.has_workspace_access()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select diskari_private.has_workspace_access_for((select auth.uid()));
$$;

create function diskari_private.paper_return_snapshot_for(account_id uuid, p_bot_id text, p_run_id uuid, p_through_sequence integer default null)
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
  where run.user_id = account_id and run.bot_id = p_bot_id and run.id = p_run_id
  group by run.revision_number;
$$;

create or replace function public.paper_return_snapshot(p_bot_id text, p_run_id uuid, p_through_sequence integer default null)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select diskari_private.paper_return_snapshot_for((select auth.uid()), p_bot_id, p_run_id, p_through_sequence);
$$;

create function diskari_private.publish_feed_bot_for(
  account_id uuid, p_author_name text, p_body text, p_bot_id text, p_revision_number integer,
  p_run_id uuid default null, p_through_sequence integer default null
)
returns public.feed_posts
language plpgsql
security definer
set search_path = ''
as $$
declare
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
    returns_snapshot := diskari_private.paper_return_snapshot_for(account_id, p_bot_id, p_run_id, p_through_sequence);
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
  insert into diskari_private.feed_post_bots (post_id, user_id, bot_id)
  values (post.id, account_id, p_bot_id);
  return diskari_private.assign_published_feed_lineage(post, p_bot_id);
end;
$$;

create or replace function public.publish_feed_bot(
  p_author_name text, p_body text, p_bot_id text, p_revision_number integer,
  p_run_id uuid default null, p_through_sequence integer default null
)
returns public.feed_posts
language sql security definer set search_path = ''
as $$
  select * from diskari_private.publish_feed_bot_for(
    (select auth.uid()), p_author_name, p_body, p_bot_id, p_revision_number, p_run_id, p_through_sequence
  );
$$;

drop function diskari_private.publish_feed_bot(text, text, text, integer, uuid, integer);

create function diskari_private.deploy_saved_paper_bot_for(account_id uuid, p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_number integer;
  saved_strategy jsonb;
  saved_target jsonb;
  bot_target jsonb;
  previous_run uuid;
  new_run uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(account_id::text, 0));

  select case when bot.kalshi_kind is null then null else jsonb_build_object(
    'kind', bot.kalshi_kind, 'ticker', bot.kalshi_ticker, 'title', bot.kalshi_title
  ) end into bot_target
  from public.bots as bot
  where bot.user_id = account_id and bot.id = p_bot_id
  for update;
  if not found then
    raise exception 'Sync the latest saved strategy before deploying.' using errcode = '22023';
  end if;

  select revision.number, revision.strategy,
    case when revision.kalshi_kind is null then null else jsonb_build_object(
      'kind', revision.kalshi_kind, 'ticker', revision.kalshi_ticker, 'title', revision.kalshi_title
    ) end
  into saved_number, saved_strategy, saved_target
  from public.bot_revisions as revision
  where revision.user_id = account_id and revision.bot_id = p_bot_id
  order by revision.number desc
  limit 1;

  if p_revision_number is null or saved_number is distinct from p_revision_number
    or not public.valid_strategy(saved_strategy) then
    raise exception 'Sync the latest saved strategy before deploying.' using errcode = '22023';
  end if;
  saved_target := coalesce(saved_target, bot_target);
  if coalesce(saved_target ->> 'kind', '') not in ('series', 'market')
    or coalesce(saved_target ->> 'ticker', '') !~ '^[A-Z0-9_-]{1,80}$'
    or coalesce(char_length(btrim(saved_target ->> 'title')), 0) not between 1 and 160 then
    raise exception 'Save a Kalshi market or series before deploying.' using errcode = '22023';
  end if;

  select deployment.run_id into previous_run
  from public.bot_deployments as deployment
  where deployment.user_id = account_id and deployment.bot_id = p_bot_id
  for update;

  if exists (
    select 1 from public.bot_deployments as deployment
    join public.paper_runs as run on run.id = deployment.run_id
    where deployment.user_id = account_id and deployment.bot_id = p_bot_id
      and deployment.status = 'live' and run.revision_number = p_revision_number
      and run.strategy = saved_strategy and run.target = saved_target
  ) then
    return previous_run;
  end if;

  update public.paper_runs set status = 'stopped', updated_at = now()
  where id = previous_run and status not in ('complete', 'stopped');

  insert into public.bot_deployments as deployment (user_id, bot_id, status)
  values (account_id, p_bot_id, 'live')
  on conflict (user_id, bot_id) do update set
    status = 'live', lease_owner = null, lease_until = null, next_poll_at = now(), updated_at = now();

  insert into public.paper_runs (user_id, bot_id, revision_number, target, strategy)
    values (account_id, p_bot_id, p_revision_number, saved_target, saved_strategy)
    returning id into new_run;
  update public.bot_deployments set run_id = new_run where user_id = account_id and bot_id = p_bot_id;
  return new_run;
end;
$$;

create function diskari_private.deploy_paper_bot_for(account_id uuid, p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  plan diskari_private.account_plans%rowtype;
  saved_agent jsonb;
  bot_limit integer;
begin
  perform diskari_private.require_trading_profile('public');
  if account_id is null then
    raise exception 'Sign in to deploy a bot.' using errcode = '42501';
  end if;

  select * into plan from diskari_private.account_plans where user_id = account_id for update;
  if plan.role is distinct from 'admin' then
    if plan.active_plan is null then
      if plan.trial_ends_at is null or plan.trial_ends_at <= clock_timestamp() then
        raise exception 'An active plan is required to deploy a bot.' using errcode = '42501';
      end if;
      bot_limit := 1;
    else
      bot_limit := case plan.active_plan when 'ten_bots' then 10 else 5 end;
    end if;
    if (select count(*) from public.bot_deployments
      where user_id = account_id and status = 'live' and bot_id is distinct from p_bot_id) >= bot_limit then
      if plan.active_plan is null then
        raise exception 'The free trial allows one deployed bot. Stop the active bot before deploying another.' using errcode = '42501';
      end if;
      raise exception using errcode = '42501',
        message = format('This plan allows %s deployed bots. Stop one before deploying another.', bot_limit);
    end if;
  end if;

  if plan.role is distinct from 'admin' and plan.active_plan is distinct from 'ten_bots' then
    select revision.strategy -> 'agent' into saved_agent
    from public.bot_revisions as revision
    where revision.user_id = account_id and revision.bot_id = p_bot_id
      and revision.number = p_revision_number;
    if jsonb_typeof(saved_agent) = 'object' then
      raise exception 'The agent is included with the 10-bot plan.' using errcode = '42501';
    end if;
  end if;
  return diskari_private.deploy_saved_paper_bot_for(account_id, p_bot_id, p_revision_number);
end;
$$;

create or replace function public.deploy_paper_bot(p_bot_id text, p_revision_number integer)
returns uuid
language sql security definer set search_path = ''
as $$
  select diskari_private.deploy_paper_bot_for((select auth.uid()), p_bot_id, p_revision_number);
$$;

drop function diskari_private.deploy_paper_bot(text, integer);

create function diskari_private.stop_paper_bot_for(account_id uuid, p_bot_id text, p_run_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('public');
  if account_id is null then
    raise exception 'Sign in to stop a bot.' using errcode = '42501';
  end if;
  update public.bot_deployments set status = 'stopped', lease_owner = null, lease_until = null, updated_at = now()
  where user_id = account_id and bot_id = p_bot_id and run_id = p_run_id and status = 'live';
  if found then
    update public.paper_runs set status = 'stopped', updated_at = now() where id = p_run_id;
  end if;
end;
$$;

create or replace function public.stop_paper_bot(p_bot_id text, p_run_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  select diskari_private.stop_paper_bot_for((select auth.uid()), p_bot_id, p_run_id);
$$;

drop function diskari_private.stop_paper_bot(text, uuid);

create function diskari_private.start_beta_paper_run_for(account_id uuid, p_round bigint, p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.beta_paper_runs%rowtype;
  saved_strategy jsonb;
  saved_number integer;
  joined_ms bigint;
  first_tick integer;
  run_id uuid;
begin
  perform diskari_private.require_trading_profile('beta');
  if not diskari_private.has_workspace_access_for(account_id) then
    raise exception 'An active plan is required to start a run.' using errcode = '42501';
  end if;
  if p_round is null or p_bot_id is null or p_revision_number is null then
    raise exception 'Choose a round and a saved revision.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(account_id::text, 0));
  select * into existing from public.beta_paper_runs where user_id = account_id and round = p_round;
  if found then
    if existing.bot_id = p_bot_id and existing.revision_number = p_revision_number then return existing.id; end if;
    raise exception 'A strategy is already running for this round.' using errcode = '23505';
  end if;

  perform 1 from public.bots as bot
  where bot.user_id = account_id and bot.id = p_bot_id
  for share;
  select revision.number, revision.strategy into saved_number, saved_strategy
  from public.bot_revisions as revision
  where revision.user_id = account_id and revision.bot_id = p_bot_id
  order by revision.number desc
  limit 1;
  if saved_number is distinct from p_revision_number or not public.valid_strategy(saved_strategy) then
    raise exception 'Sync the latest saved strategy before running it.' using errcode = '22023';
  end if;

  joined_ms := public.beta_paper_clock();
  if p_round <> joined_ms / 900000 then
    raise exception 'That round has ended. Confirm the current round.' using errcode = '22023';
  end if;
  first_tick := (joined_ms % 900000) / 10000 + 1;
  if first_tick > 82 then
    raise exception 'Enrollment has closed. Try the next round.' using errcode = '22023';
  end if;

  insert into public.beta_paper_runs (user_id, round, bot_id, revision_number, strategy, joined_ms, next_tick, next_at)
  values (account_id, p_round, p_bot_id, p_revision_number, saved_strategy, joined_ms,
    first_tick, to_timestamp((p_round * 900000 + first_tick * 10000) / 1000.0))
  returning id into run_id;
  return run_id;
end;
$$;

create or replace function public.start_beta_paper_run(p_round bigint, p_bot_id text, p_revision_number integer)
returns uuid
language sql security definer set search_path = ''
as $$
  select diskari_private.start_beta_paper_run_for((select auth.uid()), p_round, p_bot_id, p_revision_number);
$$;

drop function diskari_private.start_beta_paper_run(bigint, text, integer);

create table diskari_private.managed_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table diskari_private.managed_codex_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references diskari_private.managed_accounts(user_id) on delete cascade,
  issued_by uuid references auth.users(id) on delete set null,
  token_digest bytea not null unique,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create unique index managed_codex_one_active_grant
  on diskari_private.managed_codex_grants (user_id) where revoked_at is null;

create table diskari_private.managed_codex_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references diskari_private.managed_accounts(user_id) on delete cascade,
  grant_id uuid not null references diskari_private.managed_codex_grants(id) on delete cascade,
  action text not null check (action in ('publish', 'deploy', 'stop', 'join_round')),
  request_id uuid,
  input jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id, request_id)
);

create function diskari_private.require_managed_account_admin(p_admin_id uuid)
returns void
language plpgsql stable set search_path = ''
as $$
begin
  if not exists (select 1 from diskari_private.account_plans where user_id = p_admin_id and role = 'admin') then
    raise exception 'Diskari Admin access is required.' using errcode = '42501';
  end if;
end;
$$;

-- Auth Admin creates both the sign-in and the private registry entry in one transaction.
-- Client sign-up metadata is stored separately and cannot set this marker.
create function diskari_private.register_managed_account()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  admin_id uuid := (new.raw_app_meta_data ->> 'diskari_managed_by')::uuid;
begin
  if exists (select 1 from diskari_private.managed_accounts where user_id = new.id) then
    return new;
  end if;
  perform diskari_private.require_managed_account_admin(admin_id);
  insert into diskari_private.managed_accounts (user_id, created_by) values (new.id, admin_id);
  return new;
end;
$$;

create trigger register_managed_account after insert or update of raw_app_meta_data on auth.users
for each row when (new.raw_app_meta_data ? 'diskari_managed_by')
execute function diskari_private.register_managed_account();

create function public.managed_accounts()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform diskari_private.require_managed_account_admin((select auth.uid()));
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', managed.user_id, 'email', account.email, 'grantedAt', grant_row.created_at
    ) order by managed.created_at desc, managed.user_id)
    from diskari_private.managed_accounts as managed
    join auth.users as account on account.id = managed.user_id
    left join diskari_private.managed_codex_grants as grant_row
      on grant_row.user_id = managed.user_id and grant_row.revoked_at is null
  ), '[]'::jsonb);
end;
$$;

create function public.set_managed_codex_grant(p_user_id uuid, p_enabled boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  admin_id uuid := (select auth.uid());
  token text;
  granted_at timestamptz;
begin
  perform diskari_private.require_managed_account_admin(admin_id);
  perform 1 from diskari_private.managed_accounts where user_id = p_user_id for no key update;
  if not found then
    raise exception 'That managed account is unavailable.' using errcode = '22023';
  end if;
  update diskari_private.managed_codex_grants set revoked_at = clock_timestamp()
  where user_id = p_user_id and revoked_at is null;
  if p_enabled then
    token := 'diskari_' || encode(extensions.gen_random_bytes(32), 'hex');
    insert into diskari_private.managed_codex_grants (user_id, issued_by, token_digest)
    values (p_user_id, admin_id, extensions.digest(token, 'sha256'))
    returning created_at into granted_at;
  end if;
  return jsonb_build_object('token', token, 'grantedAt', granted_at);
end;
$$;

create function diskari_private.managed_codex_grant_for(p_token text)
returns diskari_private.managed_codex_grants
language plpgsql set search_path = ''
as $$
declare
  provided_token_digest bytea;
  grant_row diskari_private.managed_codex_grants;
begin
  if p_token is null or p_token !~ '^diskari_[0-9a-f]{64}$' then
    raise exception 'The Codex grant is invalid or revoked.' using errcode = '28000';
  end if;
  provided_token_digest := extensions.digest(p_token, 'sha256');
  select candidate.* into grant_row from diskari_private.managed_codex_grants as candidate
  where candidate.token_digest = provided_token_digest and candidate.revoked_at is null;
  if not found then
    raise exception 'The Codex grant is invalid or revoked.' using errcode = '28000';
  end if;
  return grant_row;
end;
$$;

create function public.managed_codex_action(p_token text, p_action text, p_input jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  grant_row diskari_private.managed_codex_grants := diskari_private.managed_codex_grant_for(p_token);
  account_id uuid := grant_row.user_id;
  trading_profile text := public.trading_profile();
  account_name text;
  selected_bot_id text := p_input ->> 'botId';
  revision_number integer := (p_input ->> 'revisionNumber')::integer;
  incoming_request_id uuid := (p_input ->> 'requestId')::uuid;
  selected_run_id uuid;
  run_status text;
  deployment_status text;
  post public.feed_posts;
  previous_action diskari_private.managed_codex_actions;
  result jsonb;
begin
  select coalesce(nullif(left(btrim(split_part(account.email, '@', 1)), 40), ''), 'member')
  into account_name from auth.users as account where account.id = account_id;

  if p_action = 'account' then
    return jsonb_build_object('accountId', account_id, 'authorName', account_name, 'profile', trading_profile);
  end if;

  if p_action = 'list_bots' then
    return jsonb_build_object(
      'accountId', account_id, 'authorName', account_name, 'profile', trading_profile,
      'currentRound', case when trading_profile = 'beta' then public.beta_paper_clock() / 900000 end,
      'bots', coalesce((
        select jsonb_agg(to_jsonb(item) order by item."botId")
        from (
          select bot.id as "botId", saved.strategy ->> 'name' as name, saved.number as "revisionNumber",
            deployment.status as "deploymentStatus", run.id as "runId", run.status as "runStatus"
          from public.bots as bot
          cross join lateral (
            select revision.number, revision.strategy from public.bot_revisions as revision
            where (revision.user_id, revision.bot_id) = (bot.user_id, bot.id)
            order by revision.number desc limit 1
          ) as saved
          left join public.bot_deployments as deployment on (deployment.user_id, deployment.bot_id) = (bot.user_id, bot.id)
          left join public.paper_runs as run
            on (run.user_id, run.bot_id, run.id) = (bot.user_id, bot.id, deployment.run_id)
          where bot.user_id = account_id and (
            nullif(p_input ->> 'query', '') is null
            or strpos(lower(bot.id), lower(p_input ->> 'query')) > 0
            or strpos(lower(saved.strategy ->> 'name'), lower(p_input ->> 'query')) > 0
          )
          order by bot.id limit 100
        ) as item
      ), '[]'::jsonb)
    );
  end if;

  -- Use the same lock and order as grant rotation. Recheck the grant after acquiring it.
  perform 1 from diskari_private.managed_accounts where user_id = account_id for no key update;
  grant_row := diskari_private.managed_codex_grant_for(p_token);

  case p_action
    when 'publish' then
      perform diskari_private.require_trading_profile('public');
      if incoming_request_id is null or coalesce(char_length(btrim(p_input ->> 'body')), 0) not between 1 and 500 then
        raise exception 'Choose a request ID and write a Feed post of 1 to 500 characters.' using errcode = '22023';
      end if;
      select action.* into previous_action from diskari_private.managed_codex_actions as action
      where (action.user_id, action.request_id) = (account_id, incoming_request_id);
      if found then
        if previous_action.input is distinct from p_input then
          raise exception 'This request ID already belongs to a different publication.' using errcode = '23505';
        end if;
        return previous_action.result;
      end if;
      if not diskari_private.has_workspace_access_for(account_id) then
        raise exception 'An active plan is required to post.' using errcode = '42501';
      end if;
      post := diskari_private.publish_feed_bot_for(account_id, account_name, p_input ->> 'body', selected_bot_id, revision_number);
      result := jsonb_build_object('postId', post.id, 'authorName', post.author_name, 'revisionNumber', post.revision_number);
    when 'deploy' then
      selected_run_id := diskari_private.deploy_paper_bot_for(account_id, selected_bot_id, revision_number);
      result := jsonb_build_object('runId', selected_run_id, 'deploymentStatus', 'live');
    when 'stop' then
      selected_run_id := (p_input ->> 'runId')::uuid;
      perform diskari_private.stop_paper_bot_for(account_id, selected_bot_id, selected_run_id);
      select run.status, deployment.status into run_status, deployment_status
      from public.paper_runs as run
      left join public.bot_deployments as deployment on deployment.run_id = run.id
        and (deployment.user_id, deployment.bot_id) = (run.user_id, run.bot_id)
      where (run.user_id, run.bot_id, run.id) = (account_id, selected_bot_id, selected_run_id);
      if not found then
        raise exception 'That paper run is unavailable on this account.' using errcode = '22023';
      end if;
      result := jsonb_build_object('runId', selected_run_id, 'runStatus', run_status, 'deploymentStatus', deployment_status);
    when 'join_round' then
      selected_run_id := diskari_private.start_beta_paper_run_for(account_id, (p_input ->> 'round')::bigint, selected_bot_id, revision_number);
      result := jsonb_build_object('runId', selected_run_id, 'round', (p_input ->> 'round')::bigint);
    else
      raise exception 'This Codex action is unavailable.' using errcode = '22023';
  end case;

  insert into diskari_private.managed_codex_actions (user_id, grant_id, action, request_id, input, result)
  values (account_id, grant_row.id, p_action, incoming_request_id, p_input, result);
  return result;
end;
$$;

revoke all on diskari_private.managed_accounts, diskari_private.managed_codex_grants, diskari_private.managed_codex_actions
from public, anon, authenticated, service_role;

revoke all on function diskari_private.has_workspace_access_for(uuid),
  diskari_private.paper_return_snapshot_for(uuid, text, uuid, integer),
  diskari_private.publish_feed_bot_for(uuid, text, text, text, integer, uuid, integer),
  diskari_private.deploy_saved_paper_bot_for(uuid, text, integer),
  diskari_private.deploy_paper_bot_for(uuid, text, integer),
  diskari_private.stop_paper_bot_for(uuid, text, uuid),
  diskari_private.start_beta_paper_run_for(uuid, bigint, text, integer),
  diskari_private.require_managed_account_admin(uuid), diskari_private.register_managed_account(),
  diskari_private.managed_codex_grant_for(text),
  public.managed_accounts(), public.set_managed_codex_grant(uuid, boolean), public.managed_codex_action(text, text, jsonb)
from public, anon, authenticated, service_role;

grant execute on function public.managed_accounts(), public.set_managed_codex_grant(uuid, boolean) to authenticated;
grant execute on function public.managed_codex_action(text, text, jsonb) to service_role;
