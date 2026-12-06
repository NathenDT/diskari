create table diskari_private.account_plans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  requested_plan text check (requested_plan in ('five_bots', 'ten_bots')),
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  check ((trial_started_at is null and trial_ends_at is null) or (
    trial_started_at is not null and trial_ends_at is not null
    and trial_ends_at - trial_started_at = interval '168 hours'
  ))
);

revoke all on diskari_private.account_plans from public, anon, authenticated, service_role;

-- Grandfather the accounts present at migration time. New accounts default to member.
do $$
declare
  granted bigint;
begin
  insert into diskari_private.account_plans (user_id, role) select id, 'admin' from auth.users;
  get diagnostics granted = row_count;
  raise notice 'Granted Diskari Admin access to % existing accounts.', granted;
end;
$$;

create function public.account_plan()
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
    'trialStartedAt', plan.trial_started_at,
    'trialEndsAt', plan.trial_ends_at,
    'checkedAt', clock_timestamp()
  );
end;
$$;

create function public.select_account_plan(p_choice text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  plan diskari_private.account_plans%rowtype;
  started_at timestamptz;
begin
  if account_id is null then
    raise exception 'Sign in to choose a plan.' using errcode = '42501';
  end if;
  if p_choice is null or p_choice not in ('trial', 'five_bots', 'ten_bots') then
    raise exception 'Choose an available plan.' using errcode = '22023';
  end if;

  insert into diskari_private.account_plans (user_id) values (account_id) on conflict do nothing;
  select * into plan from diskari_private.account_plans where user_id = account_id for update;
  if plan.role = 'admin' then return public.account_plan(); end if;

  if p_choice <> 'trial' then
    update diskari_private.account_plans set requested_plan = p_choice where user_id = account_id;
  elsif plan.trial_started_at is null then
    started_at := clock_timestamp();
    update diskari_private.account_plans set trial_started_at = started_at,
      trial_ends_at = started_at + interval '168 hours' where user_id = account_id;
  end if;
  return public.account_plan();
end;
$$;

create function public.has_workspace_access()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from diskari_private.account_plans
    where user_id = (select auth.uid()) and (role = 'admin' or trial_ends_at > statement_timestamp())
  );
$$;

revoke all on function public.account_plan(), public.select_account_plan(text), public.has_workspace_access()
  from public, anon, authenticated, service_role;
grant execute on function public.account_plan(), public.select_account_plan(text), public.has_workspace_access()
  to authenticated;

create policy "Feed posts require an active plan" on public.feed_posts as restrictive for all to authenticated
  using ((select public.has_workspace_access())) with check ((select public.has_workspace_access()));
create policy "Feed likes require an active plan" on public.feed_likes as restrictive for all to authenticated
  using ((select public.has_workspace_access())) with check ((select public.has_workspace_access()));
create policy "Feed comments require an active plan" on public.feed_comments as restrictive for all to authenticated
  using ((select public.has_workspace_access())) with check ((select public.has_workspace_access()));

create function diskari_private.require_feed_plan()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Publishing with returns runs as a definer and bypasses table policies.
  if (select auth.uid()) is not null and not public.has_workspace_access() then
    raise exception 'An active plan is required to share a bot.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function diskari_private.require_feed_plan() from public, anon, authenticated, service_role;
create trigger require_feed_plan before insert on public.feed_posts
  for each row execute function diskari_private.require_feed_plan();

create or replace function public.deploy_paper_bot(p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  plan diskari_private.account_plans%rowtype;
begin
  perform diskari_private.require_trading_profile('public');
  if account_id is null then
    raise exception 'Sign in to deploy a bot.' using errcode = '42501';
  end if;

  -- Serialize the limit check and deployment for concurrent requests from the same account.
  select * into plan from diskari_private.account_plans where user_id = account_id for update;
  if plan.role is distinct from 'admin' then
    if plan.trial_ends_at is null or plan.trial_ends_at <= clock_timestamp() then
      raise exception 'An active plan is required to deploy a bot.' using errcode = '42501';
    end if;
    if exists (select from public.bot_deployments where user_id = account_id and status = 'live'
      and bot_id is distinct from p_bot_id) then
      raise exception 'The free trial allows one deployed bot. Stop the active bot before deploying another.' using errcode = '42501';
    end if;
  end if;
  return diskari_private.deploy_paper_bot(p_bot_id, p_revision_number);
end;
$$;

alter function public.start_beta_paper_run(bigint, text, integer) set schema diskari_private;
revoke all on function diskari_private.start_beta_paper_run(bigint, text, integer)
  from public, anon, authenticated, service_role;

create function public.start_beta_paper_run(p_round bigint, p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('beta');
  if not public.has_workspace_access() then
    raise exception 'An active plan is required to start a run.' using errcode = '42501';
  end if;
  return diskari_private.start_beta_paper_run(p_round, p_bot_id, p_revision_number);
end;
$$;
revoke all on function public.start_beta_paper_run(bigint, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.start_beta_paper_run(bigint, text, integer) to authenticated;

create or replace function public.claim_paper_runs(p_worker_id text, p_lease_seconds integer, p_limit integer)
returns table (run_id uuid, strategy jsonb, target jsonb, sequence integer, market_ticker text, state jsonb)
language plpgsql security definer set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('public');
  with stopped as (
    update public.bot_deployments as deployment
    set status = 'stopped', lease_owner = null, lease_until = null, updated_at = now()
    from diskari_private.account_plans as plan
    where deployment.user_id = plan.user_id and deployment.status = 'live'
      and plan.role = 'member' and plan.trial_ends_at <= statement_timestamp()
    returning deployment.run_id
  )
  update public.paper_runs as run set status = 'stopped', updated_at = now()
  from stopped where run.id = stopped.run_id and run.status not in ('complete', 'stopped');
  return query select * from diskari_private.claim_paper_runs(p_worker_id, p_lease_seconds, p_limit);
end;
$$;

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
    where deployment.run_id = p_run_id and (plan.role = 'admin' or plan.trial_ends_at > clock_timestamp())
  ) then return false; end if;
  return diskari_private.record_paper_step(
    p_worker_id, p_run_id, p_sequence, p_delay_ms, p_status, p_market_ticker, p_state, p_activity
  );
end;
$$;
