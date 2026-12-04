-- Existing deployments used synthetic quotes. Require a new opt-in for public markets.
update public.bot_deployments set status = 'stopped', lease_owner = null, lease_until = null;
revoke execute on function public.set_bot_deployment(text, integer, jsonb, text, text) from authenticated;
revoke execute on function public.claim_live_deployments(text, integer) from service_role;
revoke insert, update, delete on public.paper_sessions from service_role;

alter table public.bot_deployments
  alter column market_id drop not null,
  add column run_id uuid,
  add column next_poll_at timestamptz not null default now();

drop index public.bot_deployments_live;
create index bot_deployments_due on public.bot_deployments (next_poll_at, user_id, bot_id)
  where status = 'live' and run_id is not null;

create table public.paper_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  bot_id text not null,
  revision_number integer not null check (revision_number > 0),
  target jsonb not null,
  status text not null default 'waiting' check (status in ('waiting', 'running', 'paused', 'settling', 'complete', 'stopped')),
  market_ticker text,
  state jsonb,
  sequence integer not null default 0 check (sequence >= 0),
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (user_id, bot_id) references public.bot_deployments (user_id, bot_id) on delete cascade,
  unique (user_id, bot_id, id)
);

create index paper_runs_by_bot on public.paper_runs (user_id, bot_id, started_at desc, id desc);

create table public.paper_activity (
  user_id uuid not null,
  bot_id text not null,
  run_id uuid not null,
  sequence integer not null,
  observed_at timestamptz not null,
  market_ticker text not null,
  market_side text not null check (market_side in ('yes', 'no')),
  market_percent numeric not null check (market_percent between 0 and 100),
  move_points numeric check (move_points between -100 and 100),
  return_percent numeric not null,
  trade jsonb,
  foreign key (user_id, bot_id, run_id) references public.paper_runs (user_id, bot_id, id) on delete cascade,
  primary key (user_id, bot_id, run_id, sequence)
);

alter table public.paper_runs enable row level security;
alter table public.paper_activity enable row level security;
revoke all on public.paper_runs, public.paper_activity from public, anon, authenticated;
grant select (id, user_id, bot_id, revision_number, target, status, market_ticker, sequence, started_at, updated_at)
  on public.paper_runs to authenticated;
grant select on public.paper_activity to authenticated;
create policy "Accounts can read their paper runs" on public.paper_runs for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Accounts can read their paper activity" on public.paper_activity for select to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.valid_strategy(strategy jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  field text;
  amount numeric;
  lower_bound numeric;
  upper_bound numeric;
begin
  if jsonb_typeof(strategy) is distinct from 'object' then return false; end if;
  if (select count(*) from jsonb_object_keys(strategy)) <> 9 then return false; end if;
  if not strategy ?& array[
    'schemaVersion', 'name', 'description', 'side', 'contracts',
    'maxEntryCostCents', 'cooldownMinutes', 'entry', 'exit'
  ] then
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

create function public.deploy_paper_bot(p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  saved_bot jsonb;
  saved_revision jsonb;
  saved_target jsonb;
  legacy_series text;
  previous_run uuid;
  new_run uuid;
begin
  if account_id is null then
    raise exception 'Sign in to deploy a bot.' using errcode = '42501';
  end if;
  -- Serialize with workspace deletion and other deploys from this account.
  select bot.value into saved_bot
  from public.bot_workspaces as workspace
  cross join lateral jsonb_array_elements(workspace.workspace -> 'bots') as bot
  where workspace.user_id = account_id and bot.value ->> 'id' = p_bot_id
  for update of workspace;

  saved_revision := saved_bot -> 'revisions' -> -1;
  if p_revision_number is null or saved_revision ->> 'number' is distinct from p_revision_number::text
    or not public.valid_strategy(saved_revision -> 'strategy') then
    raise exception 'Sync the latest saved strategy before deploying.' using errcode = '22023';
  end if;

  saved_target := saved_revision -> 'kalshiTarget';
  -- Earlier BTC starter revisions inherited their built-in series.
  legacy_series := upper(btrim(saved_bot ->> 'kalshiSeries'));
  if saved_target is null and saved_bot -> 'kalshiTarget' is null and legacy_series ~ '^[A-Z0-9_-]{1,80}$' then
    saved_target := jsonb_build_object('kind', 'series', 'ticker', legacy_series, 'title', legacy_series);
  end if;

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
      and deployment.status = 'live' and deployment.revision_number = p_revision_number
      and deployment.strategy = saved_revision -> 'strategy' and run.target = saved_target
  ) then
    return previous_run;
  end if;

  update public.paper_runs set status = 'stopped', updated_at = now()
  where id = previous_run and status not in ('complete', 'stopped');

  insert into public.bot_deployments as deployment (
    user_id, bot_id, revision_number, strategy, status
  ) values (
    account_id, p_bot_id, p_revision_number, saved_revision -> 'strategy', 'live'
  )
  on conflict (user_id, bot_id) do update set revision_number = excluded.revision_number,
    strategy = excluded.strategy, status = 'live', market_id = null, lease_owner = null,
    lease_until = null, next_poll_at = now(), updated_at = now();

  insert into public.paper_runs (user_id, bot_id, revision_number, target)
    values (account_id, p_bot_id, p_revision_number, saved_target) returning id into new_run;
  update public.bot_deployments set run_id = new_run where user_id = account_id and bot_id = p_bot_id;
  return new_run;
end;
$$;

create function public.stop_paper_bot(p_bot_id text, p_run_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
begin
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

create function public.stop_removed_paper_bots()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with stopped as (
    update public.bot_deployments as deployment
    set status = 'stopped', lease_owner = null, lease_until = null, updated_at = now()
    where deployment.user_id = new.user_id and deployment.status = 'live' and not exists (
      select 1 from jsonb_array_elements(new.workspace -> 'bots') as bot
      where bot.value ->> 'id' = deployment.bot_id
    )
    returning run_id
  )
  update public.paper_runs set status = 'stopped', updated_at = now() where id in (select run_id from stopped);
  return new;
end;
$$;
create trigger stop_removed_paper_bots after update of workspace on public.bot_workspaces
  for each row execute function public.stop_removed_paper_bots();

create function public.claim_paper_runs(p_worker_id text, p_lease_seconds integer, p_limit integer)
returns table (run_id uuid, strategy jsonb, target jsonb, sequence integer, market_ticker text, state jsonb)
language sql
security definer
set search_path = ''
as $$
  with due as (
    select deployment.user_id, deployment.bot_id
    from public.bot_deployments as deployment
    where deployment.status = 'live' and deployment.run_id is not null
      and deployment.next_poll_at <= now()
      and (deployment.lease_until is null or deployment.lease_until <= now())
    order by deployment.next_poll_at, deployment.user_id, deployment.bot_id
    limit greatest(1, least(100, p_limit))
    for update skip locked
  ), claimed as (
    update public.bot_deployments as deployment
    set lease_owner = p_worker_id, lease_until = now() + make_interval(secs => p_lease_seconds)
    from due where (deployment.user_id, deployment.bot_id) = (due.user_id, due.bot_id)
    returning deployment.run_id, deployment.strategy
  )
  select claimed.run_id, claimed.strategy, run.target, run.sequence, run.market_ticker, run.state
  from claimed join public.paper_runs as run on run.id = claimed.run_id;
$$;

create function public.record_paper_step(
  p_worker_id text, p_run_id uuid, p_sequence integer, p_delay_ms integer,
  p_status text, p_market_ticker text, p_state jsonb, p_activity jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  deployment public.bot_deployments%rowtype;
begin
  select * into deployment from public.bot_deployments
  where run_id = p_run_id and status = 'live' and lease_owner = p_worker_id and lease_until > clock_timestamp()
  for update;
  if not found or deployment.lease_until <= clock_timestamp() then return false; end if;

  update public.paper_runs set status = p_status, market_ticker = p_market_ticker,
    sequence = sequence + 1, state = p_state, updated_at = now()
  where id = p_run_id and sequence = p_sequence;
  if not found then return false; end if;

  if p_activity is not null then
    insert into public.paper_activity (
      user_id, bot_id, run_id, sequence, observed_at, market_ticker, market_side, market_percent, move_points, return_percent, trade
    ) values (
      deployment.user_id, deployment.bot_id, p_run_id, p_sequence + 1,
      (p_activity ->> 'time')::timestamptz, p_market_ticker, p_activity ->> 'marketSide', (p_activity ->> 'marketPercent')::numeric,
      (p_activity ->> 'movePoints')::numeric, (p_activity ->> 'returnPercent')::numeric, nullif(p_activity -> 'trade', 'null'::jsonb)
    );
  end if;

  update public.bot_deployments set status = case when p_status = 'complete' then 'stopped' else 'live' end,
    lease_owner = null, lease_until = null, next_poll_at = now() + p_delay_ms * interval '1 millisecond', updated_at = now()
  where user_id = deployment.user_id and bot_id = deployment.bot_id;
  return true;
end;
$$;

create unique index bot_deployments_run on public.bot_deployments (run_id) where run_id is not null;

revoke all on function public.deploy_paper_bot(text, integer), public.stop_paper_bot(text, uuid)
  from public, anon, authenticated;
grant execute on function public.deploy_paper_bot(text, integer), public.stop_paper_bot(text, uuid) to authenticated;

revoke all on function public.stop_removed_paper_bots() from public, anon, authenticated;
revoke all on function public.claim_paper_runs(text, integer, integer),
  public.record_paper_step(text, uuid, integer, integer, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.claim_paper_runs(text, integer, integer),
  public.record_paper_step(text, uuid, integer, integer, text, text, jsonb, jsonb) to service_role;
