-- Runs after bots and revisions are their own tables. An agent strategy is a
-- bot_revisions row. Deploy copies that strategy onto the paper run, and the
-- worker reads agent_allowed from the account that owns the run.

alter table diskari_private.account_plans
  add column active_plan text check (active_plan in ('five_bots', 'ten_bots'));

create or replace function public.account_plan()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  plan diskari_private.account_plans%rowtype;
begin
  if account_id is null then
    raise exception 'Sign in to view your plan.' using errcode = '42501';
  end if;
  select * into plan from diskari_private.account_plans where user_id = account_id;
  return jsonb_build_object(
    'role', coalesce(plan.role, 'member'),
    'requestedPlan', plan.requested_plan,
    'activePlan', plan.active_plan,
    'trialStartedAt', plan.trial_started_at,
    'trialEndsAt', plan.trial_ends_at,
    'checkedAt', clock_timestamp()
  );
end;
$$;

create or replace function public.has_workspace_access()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from diskari_private.account_plans
    where user_id = (select auth.uid())
      and (role = 'admin' or active_plan is not null or trial_ends_at > statement_timestamp())
  );
$$;

create function public.has_agent_access()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from diskari_private.account_plans
    where user_id = (select auth.uid()) and (role = 'admin' or active_plan = 'ten_bots')
  );
$$;
revoke all on function public.has_agent_access() from public, anon, authenticated, service_role;

create or replace function public.valid_strategy(strategy jsonb)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  field text;
  amount numeric;
  lower_bound numeric;
  upper_bound numeric;
  keys integer;
  agent jsonb;
begin
  if jsonb_typeof(strategy) is distinct from 'object' then return false; end if;
  select count(*) into keys from jsonb_object_keys(strategy);
  if keys not in (9, 10) then return false; end if;
  if not strategy ?& array[
    'schemaVersion', 'name', 'description', 'side', 'contracts',
    'maxEntryCostCents', 'cooldownMinutes', 'entry', 'exit'
  ] then
    return false;
  end if;
  if strategy ? 'agent' then
    if keys <> 10 then return false; end if;
    agent := strategy -> 'agent';
    if jsonb_typeof(agent) = 'object' then
      if (select count(*) from jsonb_object_keys(agent)) <> 2
        or not agent ?& array['brief', 'minEdgeCents']
        or jsonb_typeof(agent -> 'brief') is distinct from 'string'
        or char_length(btrim(agent ->> 'brief')) < 1
        or char_length(agent ->> 'brief') > 400
        or jsonb_typeof(agent -> 'minEdgeCents') is distinct from 'number' then
        return false;
      end if;
      amount := (agent ->> 'minEdgeCents')::numeric;
      if amount <> trunc(amount) or amount < 1 or amount > 40 then return false; end if;
    elsif jsonb_typeof(agent) is distinct from 'null' then
      return false;
    end if;
  elsif keys <> 9 then
    return false;
  end if;
  if strategy -> 'schemaVersion' is distinct from '1'::jsonb then return false; end if;
  if jsonb_typeof(strategy -> 'name') is distinct from 'string' then return false; end if;
  if char_length(strategy ->> 'name') > 60 or char_length(btrim(strategy ->> 'name')) < 1 then return false; end if;
  if jsonb_typeof(strategy -> 'description') is distinct from 'string' then return false; end if;
  if char_length(strategy ->> 'description') > 280 then return false; end if;
  if strategy ->> 'side' not in ('yes', 'no', 'higher') then return false; end if;

  foreach field in array array['contracts', 'maxEntryCostCents', 'cooldownMinutes']
  loop
    if jsonb_typeof(strategy -> field) is distinct from 'number' then return false; end if;
    amount := (strategy ->> field)::numeric;
    lower_bound := case field when 'cooldownMinutes' then 0 else 1 end;
    upper_bound := case field
      when 'contracts' then 10000
      when 'maxEntryCostCents' then 10000000
      else 10080
    end;
    if amount <> trunc(amount) or amount < lower_bound or amount > upper_bound then return false; end if;
  end loop;

  if not public.valid_rule_group(strategy -> 'entry') then return false; end if;
  if jsonb_typeof(strategy -> 'exit') = 'null' then return true; end if;
  return public.valid_rule_group(strategy -> 'exit');
end;
$$;

create or replace function public.deploy_paper_bot(p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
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

  if not public.has_agent_access() then
    select revision.strategy -> 'agent' into saved_agent
    from public.bot_revisions as revision
    where revision.user_id = account_id and revision.bot_id = p_bot_id
      and revision.number = p_revision_number;
    if jsonb_typeof(saved_agent) = 'object' then
      raise exception 'The agent is included with the 10-bot plan.' using errcode = '42501';
    end if;
  end if;
  return diskari_private.deploy_paper_bot(p_bot_id, p_revision_number);
end;
$$;

drop function public.claim_paper_runs(text, integer, integer);
create function public.claim_paper_runs(p_worker_id text, p_lease_seconds integer, p_limit integer)
returns table (
  run_id uuid, strategy jsonb, target jsonb, sequence integer, market_ticker text, state jsonb, agent_allowed boolean
)
language plpgsql security definer set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('public');
  with stopped as (
    update public.bot_deployments as deployment
    set status = 'stopped', lease_owner = null, lease_until = null, updated_at = now()
    from diskari_private.account_plans as plan
    where deployment.user_id = plan.user_id and deployment.status = 'live'
      and plan.role = 'member' and plan.active_plan is null and plan.trial_ends_at <= statement_timestamp()
    returning deployment.run_id
  )
  update public.paper_runs as run set status = 'stopped', updated_at = now()
  from stopped where run.id = stopped.run_id and run.status not in ('complete', 'stopped');
  return query
  select claimed.run_id, claimed.strategy, claimed.target, claimed.sequence, claimed.market_ticker, claimed.state,
    coalesce((
      select account.role = 'admin' or account.active_plan = 'ten_bots'
      from public.bot_deployments as deployment
      join diskari_private.account_plans as account on account.user_id = deployment.user_id
      where deployment.run_id = claimed.run_id
    ), false)
  from diskari_private.claim_paper_runs(p_worker_id, p_lease_seconds, p_limit) as claimed;
end;
$$;
revoke all on function public.claim_paper_runs(text, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_paper_runs(text, integer, integer) to service_role;

create or replace function public.record_paper_step(
  p_worker_id text, p_run_id uuid, p_sequence integer, p_delay_ms integer,
  p_status text, p_market_ticker text, p_state jsonb, p_activity jsonb
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('public');
  if not exists (
    select from public.bot_deployments as deployment
    join diskari_private.account_plans as plan on plan.user_id = deployment.user_id
    where deployment.run_id = p_run_id
      and (plan.role = 'admin' or plan.active_plan is not null or plan.trial_ends_at > clock_timestamp())
  ) then return false; end if;
  return diskari_private.record_paper_step(
    p_worker_id, p_run_id, p_sequence, p_delay_ms, p_status, p_market_ticker, p_state, p_activity
  );
end;
$$;
