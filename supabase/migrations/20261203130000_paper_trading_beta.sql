create schema if not exists diskari_private;

create table diskari_private.trading_config (
  singleton boolean primary key default true check (singleton),
  profile text not null check (profile in ('public', 'beta'))
);
insert into diskari_private.trading_config (profile) values ('public');

create function public.trading_profile()
returns text
language sql stable security definer set search_path = ''
as $$ select profile from diskari_private.trading_config where singleton $$;

revoke all on function public.trading_profile() from public;
grant execute on function public.trading_profile() to anon, authenticated, service_role;

create function diskari_private.require_trading_profile(expected text)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if public.trading_profile() is distinct from expected then
    raise exception 'This operation is unavailable on this trading profile.' using errcode = '42501';
  end if;
end;
$$;

-- Keep the original implementations behind a database guard, including for direct RPC callers.
alter function public.deploy_paper_bot(text, integer) set schema diskari_private;
alter function public.stop_paper_bot(text, uuid) set schema diskari_private;
alter function public.claim_paper_runs(text, integer, integer) set schema diskari_private;
alter function public.record_paper_step(text, uuid, integer, integer, text, text, jsonb, jsonb) set schema diskari_private;

revoke all on all functions in schema diskari_private from public, anon, authenticated, service_role;

create function public.deploy_paper_bot(p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('public');
  return diskari_private.deploy_paper_bot(p_bot_id, p_revision_number);
end;
$$;

create function public.stop_paper_bot(p_bot_id text, p_run_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('public');
  perform diskari_private.stop_paper_bot(p_bot_id, p_run_id);
end;
$$;

create function public.claim_paper_runs(p_worker_id text, p_lease_seconds integer, p_limit integer)
returns table (run_id uuid, strategy jsonb, target jsonb, sequence integer, market_ticker text, state jsonb)
language plpgsql security definer set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('public');
  return query select * from diskari_private.claim_paper_runs(p_worker_id, p_lease_seconds, p_limit);
end;
$$;

create function public.record_paper_step(
  p_worker_id text, p_run_id uuid, p_sequence integer, p_delay_ms integer,
  p_status text, p_market_ticker text, p_state jsonb, p_activity jsonb
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('public');
  return diskari_private.record_paper_step(
    p_worker_id, p_run_id, p_sequence, p_delay_ms, p_status, p_market_ticker, p_state, p_activity
  );
end;
$$;

-- The round is floor(Unix milliseconds / 900000). Tick 84 is the settlement checkpoint.
create table public.beta_paper_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  round bigint not null check (round >= 0),
  bot_id text not null,
  revision_number integer not null check (revision_number > 0),
  strategy jsonb not null,
  joined_ms bigint not null,
  next_tick integer not null check (next_tick between 1 and 84),
  next_at timestamptz not null,
  state jsonb,
  cash bigint not null default 10000000 check (cash >= 0),
  outcome text check (outcome in ('yes', 'no')),
  lease_owner text,
  lease_until timestamptz,
  unique (user_id, round),
  unique (user_id, id)
);
create index beta_paper_runs_due on public.beta_paper_runs (next_at, id) where outcome is null;

create table public.beta_paper_fills (
  user_id uuid not null,
  run_id uuid not null,
  tick integer not null check (tick between 1 and 84),
  trade jsonb not null,
  cash_after bigint not null check (cash_after >= 0),
  primary key (run_id, tick),
  foreign key (user_id, run_id) references public.beta_paper_runs (user_id, id) on delete cascade
);
alter table public.beta_paper_runs enable row level security;
alter table public.beta_paper_fills enable row level security;
revoke all on public.beta_paper_runs, public.beta_paper_fills from public, anon, authenticated;
grant select (id, user_id, round, bot_id, revision_number, strategy, joined_ms, cash, outcome)
  on public.beta_paper_runs to authenticated;
grant select on public.beta_paper_fills to authenticated;
create policy "Read own beta paper runs" on public.beta_paper_runs for select to authenticated
  using ((select auth.uid()) = user_id and (select public.trading_profile()) = 'beta');
create policy "Read own beta paper fills" on public.beta_paper_fills for select to authenticated
  using ((select auth.uid()) = user_id and (select public.trading_profile()) = 'beta');

create function public.beta_paper_clock()
returns bigint
language plpgsql security definer set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('beta');
  return floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
end;
$$;

create function public.start_beta_paper_run(p_round bigint, p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  existing public.beta_paper_runs%rowtype;
  saved_revision jsonb;
  joined_ms bigint;
  first_tick integer;
  run_id uuid;
begin
  perform diskari_private.require_trading_profile('beta');
  if account_id is null then
    raise exception 'Sign in to start paper trading.' using errcode = '42501';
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

  select bot.value -> 'revisions' -> -1 into saved_revision
  from public.bot_workspaces as workspace
  cross join lateral jsonb_array_elements(workspace.workspace -> 'bots') as bot
  where workspace.user_id = account_id and bot.value ->> 'id' = p_bot_id
  for share of workspace;
  if saved_revision ->> 'number' is distinct from p_revision_number::text
    or not public.valid_strategy(saved_revision -> 'strategy') then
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
  values (account_id, p_round, p_bot_id, p_revision_number, saved_revision -> 'strategy', joined_ms,
    first_tick, to_timestamp((p_round * 900000 + first_tick * 10000) / 1000.0))
  returning id into run_id;
  return run_id;
end;
$$;

create function public.claim_beta_paper_runs(p_worker_id text, p_lease_seconds integer, p_limit integer)
returns table (id uuid, round bigint, strategy jsonb, next_tick integer, state jsonb, as_of_ms bigint)
language plpgsql security definer set search_path = ''
as $$
declare
  sampled_at timestamptz := clock_timestamp();
begin
  perform diskari_private.require_trading_profile('beta');
  return query
  with due as (
    select run.id from public.beta_paper_runs as run
    where run.outcome is null and run.next_at <= sampled_at
      and (run.lease_until is null or run.lease_until <= sampled_at)
    order by run.next_at, run.id
    limit greatest(1, least(100, p_limit))
    for update skip locked
  )
  update public.beta_paper_runs as run
  set lease_owner = p_worker_id, lease_until = clock_timestamp() + make_interval(secs => p_lease_seconds)
  from due where run.id = due.id
  returning run.id, run.round, run.strategy, run.next_tick, run.state,
    floor(extract(epoch from sampled_at) * 1000)::bigint;
end;
$$;

create function public.record_beta_paper_batch(
  p_worker_id text, p_run_id uuid, p_expected_tick integer, p_next_tick integer,
  p_state jsonb, p_fills jsonb, p_outcome text
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  run public.beta_paper_runs%rowtype;
begin
  perform diskari_private.require_trading_profile('beta');
  select * into run from public.beta_paper_runs
  where id = p_run_id and outcome is null and next_tick = p_expected_tick and lease_owner = p_worker_id
  for update;
  if not found or run.lease_until <= clock_timestamp() then return false; end if;

  insert into public.beta_paper_fills (user_id, run_id, tick, trade, cash_after)
    select run.user_id, run.id, fill.tick, fill.trade, fill.cash_after
    from jsonb_to_recordset(p_fills) as fill(tick integer, trade jsonb, cash_after bigint);

  update public.beta_paper_runs
  set next_tick = p_next_tick, state = p_state, cash = (p_state ->> 'cash')::bigint, outcome = p_outcome,
    lease_owner = null, lease_until = null,
    next_at = to_timestamp((run.round * 900000 + case when p_next_tick = 84 then 870000 else p_next_tick * 10000 end) / 1000.0)
  where id = p_run_id;
  return true;
end;
$$;

create function public.release_beta_paper_leases(p_worker_id text)
returns void
language sql security definer set search_path = ''
as $$
  update public.beta_paper_runs set lease_owner = null, lease_until = null where lease_owner = p_worker_id
$$;

revoke all on function public.deploy_paper_bot(text, integer), public.stop_paper_bot(text, uuid),
  public.beta_paper_clock(), public.start_beta_paper_run(bigint, text, integer),
  public.claim_paper_runs(text, integer, integer), public.record_paper_step(text, uuid, integer, integer, text, text, jsonb, jsonb),
  public.claim_beta_paper_runs(text, integer, integer),
  public.record_beta_paper_batch(text, uuid, integer, integer, jsonb, jsonb, text), public.release_beta_paper_leases(text)
  from public, anon, authenticated, service_role;
grant execute on function public.deploy_paper_bot(text, integer), public.stop_paper_bot(text, uuid),
  public.beta_paper_clock(), public.start_beta_paper_run(bigint, text, integer) to authenticated;
grant execute on function public.claim_paper_runs(text, integer, integer),
  public.record_paper_step(text, uuid, integer, integer, text, text, jsonb, jsonb),
  public.claim_beta_paper_runs(text, integer, integer),
  public.record_beta_paper_batch(text, uuid, integer, integer, jsonb, jsonb, text), public.release_beta_paper_leases(text)
  to service_role;
