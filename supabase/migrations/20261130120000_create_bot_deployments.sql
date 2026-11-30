create function public.valid_rule_group(rules jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  condition jsonb;
  signal text;
  amount numeric;
  lower_bound numeric;
  upper_bound numeric;
begin
  if jsonb_typeof(rules) is distinct from 'object' then return false; end if;
  if (select count(*) from jsonb_object_keys(rules)) <> 2 then return false; end if;
  if not (rules ? 'match' and rules ? 'conditions') then return false; end if;
  if rules ->> 'match' not in ('all', 'any') then return false; end if;
  if jsonb_typeof(rules -> 'conditions') is distinct from 'array' then return false; end if;
  if jsonb_array_length(rules -> 'conditions') < 1 or jsonb_array_length(rules -> 'conditions') > 8 then return false; end if;

  for condition in select value from jsonb_array_elements(rules -> 'conditions')
  loop
    if jsonb_typeof(condition) is distinct from 'object' then return false; end if;
    if (select count(*) from jsonb_object_keys(condition)) <> 3 then return false; end if;
    if not (condition ? 'signal' and condition ? 'operator' and condition ? 'value') then return false; end if;
    if condition ->> 'operator' not in ('lte', 'gte', 'lt', 'gt') then return false; end if;
    if jsonb_typeof(condition -> 'value') is distinct from 'number' then return false; end if;

    signal := condition ->> 'signal';
    amount := (condition ->> 'value')::numeric;
    lower_bound := case signal
      when 'midpoint' then 0
      when 'spread' then 0
      when 'priceChange5m' then -100
      when 'volume5m' then 0
      when 'minutesToClose' then 0
      else null
    end;
    upper_bound := case signal
      when 'midpoint' then 100
      when 'spread' then 100
      when 'priceChange5m' then 100
      when 'volume5m' then 1000000000
      when 'minutesToClose' then 525600
      else null
    end;
    if lower_bound is null or amount < lower_bound or amount > upper_bound then return false; end if;
  end loop;

  return true;
end;
$$;

create function public.valid_strategy(strategy jsonb)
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
  if strategy ->> 'side' not in ('yes', 'no') then return false; end if;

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

revoke all on function public.valid_rule_group(jsonb) from public, anon, authenticated;
revoke all on function public.valid_strategy(jsonb) from public, anon, authenticated;

create table public.bot_deployments (
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_id text not null check (bot_id ~ '^[A-Za-z0-9-]{1,80}$'),
  revision_number integer not null check (revision_number > 0),
  strategy jsonb not null,
  market_id text not null check (market_id in ('rate-decision', 'nyc-high', 'game-total')),
  status text not null check (status in ('live', 'stopped')),
  lease_owner text,
  lease_until timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, bot_id)
);

create index bot_deployments_live on public.bot_deployments (lease_until)
  where status = 'live';

create table public.paper_sessions (
  user_id uuid not null,
  bot_id text not null,
  revision_number integer not null check (revision_number > 0),
  market_id text not null check (market_id in ('rate-decision', 'nyc-high', 'game-total')),
  quote_index integer not null check (quote_index >= 0),
  status text not null check (status in ('running', 'complete')),
  net_pnl bigint not null,
  realized_pnl bigint not null,
  drawdown bigint not null check (drawdown >= 0),
  fills integer not null check (fills >= 0),
  open_position jsonb,
  cash bigint not null check (cash > 0),
  fee bigint not null check (fee >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, bot_id),
  foreign key (user_id, bot_id) references public.bot_deployments (user_id, bot_id) on delete cascade,
  constraint paper_session_position check (
    open_position is null or (
      jsonb_typeof(open_position) = 'object'
      and open_position ?& array['contracts', 'mark', 'unrealizedPnl']
    )
  )
);

alter table public.bot_deployments enable row level security;
alter table public.paper_sessions enable row level security;

revoke all on table public.bot_deployments from public, anon, authenticated;
revoke all on table public.paper_sessions from public, anon, authenticated;
grant select on table public.bot_deployments to authenticated;
grant select on table public.paper_sessions to authenticated;
grant select, insert, update, delete on table public.bot_deployments to service_role;
grant select, insert, update, delete on table public.paper_sessions to service_role;

create policy "Accounts can read their bot deployments"
  on public.bot_deployments for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Accounts can read their paper sessions"
  on public.paper_sessions for select to authenticated
  using ((select auth.uid()) = user_id);

create function public.set_bot_deployment(
  p_bot_id text,
  p_revision_number integer,
  p_strategy jsonb,
  p_market_id text,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  existing_revision integer;
  existing_market text;
  existing_status text;
  session_status text;
  reset_session boolean;
begin
  if account_id is null then
    raise exception 'Sign in before changing a deployment.' using errcode = '42501';
  end if;
  if p_bot_id is null or p_bot_id !~ '^[A-Za-z0-9-]{1,80}$' then
    raise exception 'Bot id is not valid.' using errcode = '22023';
  end if;
  if p_revision_number is null or p_revision_number <= 0 then
    raise exception 'Choose a saved revision.' using errcode = '22023';
  end if;
  if p_market_id not in ('rate-decision', 'nyc-high', 'game-total') then
    raise exception 'This market cannot run on the worker.' using errcode = '22023';
  end if;
  if p_status not in ('live', 'stopped') then
    raise exception 'Choose live or stopped.' using errcode = '22023';
  end if;
  if not public.valid_strategy(p_strategy) then
    raise exception 'The strategy is not valid.' using errcode = '22023';
  end if;

  select deployment.revision_number, deployment.market_id, deployment.status
    into existing_revision, existing_market, existing_status
  from public.bot_deployments as deployment
  where deployment.user_id = account_id and deployment.bot_id = p_bot_id;

  select session.status into session_status
  from public.paper_sessions as session
  where session.user_id = account_id and session.bot_id = p_bot_id;

  reset_session := p_status = 'live' and (
    existing_status is null
    or existing_status is distinct from 'live'
    or existing_revision is distinct from p_revision_number
    or existing_market is distinct from p_market_id
    or session_status = 'complete'
  );

  insert into public.bot_deployments as deployment (
    user_id, bot_id, revision_number, strategy, market_id, status, updated_at
  ) values (
    account_id, p_bot_id, p_revision_number, p_strategy, p_market_id, p_status, now()
  )
  on conflict (user_id, bot_id) do update
  set revision_number = excluded.revision_number,
      strategy = excluded.strategy,
      market_id = excluded.market_id,
      status = excluded.status,
      lease_owner = case when excluded.status = 'stopped' then null else deployment.lease_owner end,
      lease_until = case when excluded.status = 'stopped' then null else deployment.lease_until end,
      updated_at = now();

  if reset_session then
    delete from public.paper_sessions as session
    where session.user_id = account_id and session.bot_id = p_bot_id;
  end if;
end;
$$;

create function public.claim_live_deployments(p_worker_id text, p_lease_seconds integer)
returns setof public.bot_deployments
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'Only the worker can claim deployments.' using errcode = '42501';
  end if;
  if p_worker_id is null or length(btrim(p_worker_id)) = 0 or p_lease_seconds is null or p_lease_seconds <= 0 then
    raise exception 'Worker claim is not valid.' using errcode = '22023';
  end if;

  return query
  update public.bot_deployments as deployment
  set lease_owner = p_worker_id,
      lease_until = now() + make_interval(secs => p_lease_seconds)
  where deployment.status = 'live'
    and (
      deployment.lease_until is null
      or deployment.lease_until < now()
      or deployment.lease_owner = p_worker_id
    )
  returning deployment.*;
end;
$$;

create function public.release_worker_leases(p_worker_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'Only the worker can release deployments.' using errcode = '42501';
  end if;
  if p_worker_id is null or length(btrim(p_worker_id)) = 0 then
    raise exception 'Worker id is not valid.' using errcode = '22023';
  end if;

  update public.bot_deployments as deployment
  set lease_owner = null, lease_until = null
  where deployment.lease_owner = p_worker_id;
end;
$$;

revoke all on function public.set_bot_deployment(text, integer, jsonb, text, text) from public, anon;
grant execute on function public.set_bot_deployment(text, integer, jsonb, text, text) to authenticated;

revoke all on function public.claim_live_deployments(text, integer) from public, anon, authenticated;
grant execute on function public.claim_live_deployments(text, integer) to service_role;

revoke all on function public.release_worker_leases(text) from public, anon, authenticated;
grant execute on function public.release_worker_leases(text) to service_role;
