-- Bots and revisions leave the account JSON document. Each paper run keeps the
-- strategy it started with. Synthetic sessions, the demo todos table, and
-- personal Kalshi keys are retired.
-- Strategy bounds stay aligned with packages/core/src/strategy.ts.

drop function public.set_bot_deployment(text, integer, jsonb, text, text);
drop function public.claim_live_deployments(text, integer);
drop table public.paper_sessions;
drop table public.todos;
drop table public.user_kalshi_credentials;

create table public.bots (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9-]{1,80}$'),
  position integer not null check (position > 0),
  draft jsonb not null,
  suggested_market_id text not null check (char_length(suggested_market_id) between 1 and 80),
  kalshi_kind text,
  kalshi_ticker text,
  kalshi_title text,
  source_example_id text,
  source_creator text,
  source_name text,
  messages jsonb,
  paper_prompt_pending boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  primary key (user_id, id),
  constraint bots_draft check (jsonb_typeof(draft) = 'object'),
  constraint bots_messages check (messages is null or (jsonb_typeof(messages) = 'array' and jsonb_array_length(messages) <= 80)),
  constraint bots_kalshi_target check (
    (kalshi_kind is null and kalshi_ticker is null and kalshi_title is null)
    or (
      kalshi_kind in ('series', 'market')
      and kalshi_ticker ~ '^[A-Z0-9_-]{1,80}$'
      and char_length(btrim(kalshi_title)) between 1 and 160
    )
  ),
  constraint bots_source check (
    (source_example_id is null and source_creator is null and source_name is null)
    or (
      char_length(source_example_id) between 1 and 80
      and char_length(source_creator) between 1 and 80
      and char_length(source_name) between 1 and 80
    )
  )
);

create index bots_account_order on public.bots (user_id, position, id);

create table public.bot_revisions (
  user_id uuid not null,
  bot_id text not null,
  number integer not null check (number > 0),
  strategy jsonb not null,
  kalshi_kind text,
  kalshi_ticker text,
  kalshi_title text,
  saved_at bigint not null check (saved_at >= 0),
  primary key (user_id, bot_id, number),
  foreign key (user_id, bot_id) references public.bots (user_id, id) on delete cascade,
  constraint bot_revisions_strategy check (public.valid_strategy(strategy)),
  constraint bot_revisions_target check (
    (kalshi_kind is null and kalshi_ticker is null and kalshi_title is null)
    or (
      kalshi_kind in ('series', 'market')
      and kalshi_ticker ~ '^[A-Z0-9_-]{1,80}$'
      and char_length(btrim(kalshi_title)) between 1 and 160
    )
  )
);

comment on table public.bots is 'One row per bot. The draft and chat stay JSON. Each save bumps this row''s revision.';
comment on table public.bot_revisions is 'Saved strategies for a bot. Deploy and beta start copy one row onto the run.';

alter table public.bot_workspaces add column active_bot_id text;

alter table public.bots enable row level security;
alter table public.bot_revisions enable row level security;
revoke all on public.bots, public.bot_revisions from public, anon, authenticated;
grant select on public.bots, public.bot_revisions to authenticated;

create policy "Accounts can read their bots"
  on public.bots for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Accounts can read their bot revisions"
  on public.bot_revisions for select to authenticated
  using ((select auth.uid()) = user_id);

create function diskari_private.migrate_target(value jsonb, legacy text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(value) = 'object'
      and value ->> 'kind' in ('series', 'market')
      and coalesce(value ->> 'ticker', '') ~ '^[A-Z0-9_-]{1,80}$'
      and char_length(btrim(coalesce(value ->> 'title', ''))) between 1 and 160
      then jsonb_build_object('kind', value ->> 'kind', 'ticker', value ->> 'ticker', 'title', btrim(value ->> 'title'))
    when upper(btrim(coalesce(legacy, ''))) ~ '^[A-Z0-9_-]{1,80}$'
      then jsonb_build_object('kind', 'series', 'ticker', upper(btrim(legacy)), 'title', upper(btrim(legacy)))
    else null
  end
$$;

create function diskari_private.migrate_draft_group(group_value jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(group_value) is distinct from 'object' then null
    else jsonb_build_object(
      'match', group_value -> 'match',
      'conditions', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'signal', item.condition -> 'signal',
            'operator', item.condition -> 'operator',
            'value', to_jsonb(item.condition ->> 'value')
          )
          order by item.ordinality
        )
        from jsonb_array_elements(group_value -> 'conditions') with ordinality as item(condition, ordinality)
      ), '[]'::jsonb)
    )
  end
$$;

create function diskari_private.migrate_draft(bot jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  strategy jsonb := bot -> 'revisions' -> -1 -> 'strategy';
begin
  if jsonb_typeof(bot -> 'draft') = 'object' then
    return bot -> 'draft';
  end if;
  if jsonb_typeof(strategy) is distinct from 'object' then
    return null;
  end if;
  return jsonb_build_object(
    'schemaVersion', 1,
    'name', strategy -> 'name',
    'description', strategy -> 'description',
    'side', strategy -> 'side',
    'contracts', to_jsonb(strategy ->> 'contracts'),
    'maxEntryCostCents', to_jsonb(strategy ->> 'maxEntryCostCents'),
    'cooldownMinutes', to_jsonb(strategy ->> 'cooldownMinutes'),
    'entry', diskari_private.migrate_draft_group(strategy -> 'entry'),
    'exit', case
      when strategy -> 'exit' is null or jsonb_typeof(strategy -> 'exit') = 'null' then 'null'::jsonb
      else diskari_private.migrate_draft_group(strategy -> 'exit')
    end
  );
end;
$$;

do $migration$
declare
  workspace_row record;
  bot jsonb;
  ordinal integer;
  draft jsonb;
  target jsonb;
  messages jsonb;
  suggested text;
  stored_id text;
  revision_row jsonb;
  revision_target jsonb;
  stored_number integer;
  stored_at bigint;
begin
  for workspace_row in select user_id, workspace from public.bot_workspaces
  loop
    for bot, ordinal in
      select item.value, item.ordinality::integer
      from jsonb_array_elements(coalesce(workspace_row.workspace -> 'bots', '[]'::jsonb)) with ordinality as item(value, ordinality)
    loop
      stored_id := bot ->> 'id';
      if stored_id is null or stored_id !~ '^[A-Za-z0-9-]{1,80}$' then
        raise exception 'Bot id % cannot be stored.', coalesce(stored_id, 'null');
      end if;
      draft := diskari_private.migrate_draft(bot);
      if draft is null then
        raise exception 'Bot % for account % has no draft or strategy to migrate.', stored_id, workspace_row.user_id;
      end if;
      suggested := coalesce(nullif(btrim(bot ->> 'suggestedMarketId'), ''), 'rate-decision');
      if char_length(suggested) > 80 then
        raise exception 'Bot % has a market id longer than 80 characters.', stored_id;
      end if;
      target := diskari_private.migrate_target(bot -> 'kalshiTarget', bot ->> 'kalshiSeries');
      messages := null;
      if jsonb_typeof(bot -> 'messages') = 'array' then
        select jsonb_agg(recent.value order by recent.ordinality) into messages
        from (
          select item.value, item.ordinality
          from jsonb_array_elements(bot -> 'messages') with ordinality as item(value, ordinality)
          where jsonb_typeof(item.value) = 'object'
          order by item.ordinality desc
          limit 80
        ) as recent;
        if messages = '[]'::jsonb then
          messages := null;
        end if;
      end if;

      insert into public.bots as saved (
        user_id, id, position, draft, suggested_market_id,
        kalshi_kind, kalshi_ticker, kalshi_title,
        source_example_id, source_creator, source_name,
        messages, paper_prompt_pending
      ) values (
        workspace_row.user_id, stored_id, ordinal, draft, suggested,
        target ->> 'kind', target ->> 'ticker', target ->> 'title',
        case
          when jsonb_typeof(bot -> 'source') = 'object'
            and char_length(bot -> 'source' ->> 'exampleId') between 1 and 80
            and char_length(bot -> 'source' ->> 'creator') between 1 and 80
            and char_length(bot -> 'source' ->> 'name') between 1 and 80
          then bot -> 'source' ->> 'exampleId'
        end,
        case
          when jsonb_typeof(bot -> 'source') = 'object'
            and char_length(bot -> 'source' ->> 'exampleId') between 1 and 80
            and char_length(bot -> 'source' ->> 'creator') between 1 and 80
            and char_length(bot -> 'source' ->> 'name') between 1 and 80
          then bot -> 'source' ->> 'creator'
        end,
        case
          when jsonb_typeof(bot -> 'source') = 'object'
            and char_length(bot -> 'source' ->> 'exampleId') between 1 and 80
            and char_length(bot -> 'source' ->> 'creator') between 1 and 80
            and char_length(bot -> 'source' ->> 'name') between 1 and 80
          then bot -> 'source' ->> 'name'
        end,
        messages,
        coalesce(bot -> 'paperPromptPending' = 'true'::jsonb, false)
      )
      on conflict (user_id, id) do update set
        draft = excluded.draft,
        suggested_market_id = excluded.suggested_market_id,
        kalshi_kind = excluded.kalshi_kind,
        kalshi_ticker = excluded.kalshi_ticker,
        kalshi_title = excluded.kalshi_title,
        source_example_id = excluded.source_example_id,
        source_creator = excluded.source_creator,
        source_name = excluded.source_name,
        messages = excluded.messages,
        paper_prompt_pending = excluded.paper_prompt_pending;

      delete from public.bot_revisions as revision
      where revision.user_id = workspace_row.user_id and revision.bot_id = stored_id;
      if jsonb_typeof(bot -> 'revisions') = 'array' then
        for revision_row in select value from jsonb_array_elements(bot -> 'revisions')
        loop
          if jsonb_typeof(revision_row -> 'number') is distinct from 'number'
            or not public.valid_strategy(revision_row -> 'strategy') then
            raise exception 'Bot % has a revision that is not a valid strategy.', stored_id;
          end if;
          stored_number := trunc((revision_row ->> 'number')::numeric)::integer;
          if stored_number <= 0 or (revision_row ->> 'number')::numeric <> stored_number then
            raise exception 'Bot % has a revision number that is not a positive integer.', stored_id;
          end if;
          if revision_row ? 'savedAt' and jsonb_typeof(revision_row -> 'savedAt') = 'number'
            and (revision_row ->> 'savedAt')::numeric = trunc((revision_row ->> 'savedAt')::numeric)
            and (revision_row ->> 'savedAt')::numeric >= 0 then
            stored_at := trunc((revision_row ->> 'savedAt')::numeric)::bigint;
          else
            stored_at := 0;
          end if;
          revision_target := diskari_private.migrate_target(revision_row -> 'kalshiTarget', null);
          insert into public.bot_revisions (
            user_id, bot_id, number, strategy, kalshi_kind, kalshi_ticker, kalshi_title, saved_at
          ) values (
            workspace_row.user_id, stored_id, stored_number, revision_row -> 'strategy',
            revision_target ->> 'kind', revision_target ->> 'ticker', revision_target ->> 'title', stored_at
          )
          on conflict (user_id, bot_id, number) do update set
            strategy = excluded.strategy,
            kalshi_kind = excluded.kalshi_kind,
            kalshi_ticker = excluded.kalshi_ticker,
            kalshi_title = excluded.kalshi_title,
            saved_at = excluded.saved_at;
        end loop;
      end if;
    end loop;

    update public.bot_workspaces as workspace
    set active_bot_id = coalesce(
      (
        select saved.id from public.bots as saved
        where saved.user_id = workspace.user_id and saved.id = workspace.workspace ->> 'activeId'
      ),
      (
        select saved.id from public.bots as saved
        where saved.user_id = workspace.user_id
        order by saved.position, saved.id
        limit 1
      )
    )
    where workspace.user_id = workspace_row.user_id;
  end loop;
end;
$migration$;

alter table public.paper_runs add column strategy jsonb;

update public.paper_runs as run
set strategy = revision.strategy
from public.bot_revisions as revision
where run.strategy is null
  and revision.user_id = run.user_id
  and revision.bot_id = run.bot_id
  and revision.number = run.revision_number;

update public.paper_runs as run
set strategy = deployment.strategy
from public.bot_deployments as deployment
where run.strategy is null
  and deployment.run_id = run.id
  and public.valid_strategy(deployment.strategy);

update public.paper_runs as run
set strategy = deployment.strategy
from public.bot_deployments as deployment
where run.strategy is null
  and deployment.user_id = run.user_id
  and deployment.bot_id = run.bot_id
  and public.valid_strategy(deployment.strategy);

do $$
begin
  if exists (select 1 from public.paper_runs where strategy is null or not public.valid_strategy(strategy)) then
    raise exception 'Paper runs are missing a valid strategy snapshot.';
  end if;
end;
$$;

alter table public.paper_runs alter column strategy set not null;
alter table public.paper_runs add constraint paper_runs_strategy check (public.valid_strategy(strategy));
comment on column public.paper_runs.strategy is 'Strategy copied from the saved revision when the run starts.';
grant select (strategy) on public.paper_runs to authenticated;

-- Replace functions that read the account document or deployment strategy before those columns go away.
drop trigger stop_removed_paper_bots on public.bot_workspaces;

create or replace function public.stop_removed_paper_bots()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with stopped as (
    update public.bot_deployments as deployment
    set status = 'stopped', lease_owner = null, lease_until = null, updated_at = now()
    where deployment.user_id = old.user_id and deployment.bot_id = old.id and deployment.status = 'live'
    returning run_id
  )
  update public.paper_runs set status = 'stopped', updated_at = now() where id in (select run_id from stopped);
  return old;
end;
$$;

create trigger stop_removed_paper_bots after delete on public.bots
  for each row execute function public.stop_removed_paper_bots();

create or replace function diskari_private.start_beta_paper_run(p_round bigint, p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  existing public.beta_paper_runs%rowtype;
  saved_strategy jsonb;
  saved_number integer;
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
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform diskari_private.require_trading_profile('beta');
  if not public.has_workspace_access() then
    raise exception 'An active plan is required to start a run.' using errcode = '42501';
  end if;
  return diskari_private.start_beta_paper_run(p_round, p_bot_id, p_revision_number);
end;
$$;

create or replace function public.publish_feed_bot_with_returns(
  p_author_name text, p_body text, p_bot_id text, p_revision_number integer, p_run_id uuid, p_through_sequence integer
)
returns public.feed_posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  market_id text;
  saved_strategy jsonb;
  saved_number integer;
  snapshot jsonb;
  post public.feed_posts;
begin
  if account_id is null then
    raise exception 'Sign in to post to the Feed.' using errcode = '42501';
  end if;

  select bot.suggested_market_id into market_id
  from public.bots as bot
  where bot.user_id = account_id and bot.id = p_bot_id;
  select revision.number, revision.strategy into saved_number, saved_strategy
  from public.bot_revisions as revision
  where revision.user_id = account_id and revision.bot_id = p_bot_id
  order by revision.number desc
  limit 1;

  snapshot := public.paper_return_snapshot(p_bot_id, p_run_id, p_through_sequence);
  if p_revision_number is null or p_through_sequence is null
    or saved_number is distinct from p_revision_number
    or snapshot ->> 'revisionNumber' is distinct from p_revision_number::text
    or snapshot -> 'points' -> -1 ->> 2 is distinct from p_through_sequence::text then
    raise exception 'These paper returns are unavailable for the latest saved revision.' using errcode = '22023';
  end if;

  insert into public.feed_posts (user_id, author_name, body, market_id, strategy, paper_return)
    values (account_id, btrim(p_author_name), btrim(p_body), market_id, saved_strategy, snapshot)
    returning * into post;
  return post;
end;
$$;

drop function public.deploy_paper_bot(text, integer);
drop function public.claim_paper_runs(text, integer, integer);
drop function public.record_paper_step(text, uuid, integer, integer, text, text, jsonb, jsonb);
drop function diskari_private.deploy_paper_bot(text, integer);
drop function diskari_private.claim_paper_runs(text, integer, integer);
drop function diskari_private.record_paper_step(text, uuid, integer, integer, text, text, jsonb, jsonb);

alter table public.bot_deployments
  drop column market_id,
  drop column strategy,
  drop column revision_number;

drop function public.save_bot_workspace(uuid, integer, jsonb);
drop trigger if exists stop_removed_paper_bots on public.bot_workspaces;
drop policy "Accounts can create their bot workspace" on public.bot_workspaces;
drop policy "Accounts can update their bot workspace" on public.bot_workspaces;
revoke insert, update on public.bot_workspaces from authenticated;

alter table public.bot_workspaces
  drop column workspace,
  drop column revision;

alter table public.bot_workspaces
  add constraint bot_workspaces_active_bot
  foreign key (user_id, active_bot_id) references public.bots (user_id, id) on delete set null (active_bot_id);

comment on table public.bot_workspaces is 'The bot this account currently has open.';

create function diskari_private.deploy_paper_bot(p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  saved_number integer;
  saved_strategy jsonb;
  saved_target jsonb;
  bot_target jsonb;
  previous_run uuid;
  new_run uuid;
begin
  if account_id is null then
    raise exception 'Sign in to deploy a bot.' using errcode = '42501';
  end if;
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

create function public.deploy_paper_bot(p_bot_id text, p_revision_number integer)
returns uuid
language plpgsql
security definer
set search_path = ''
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

create function diskari_private.claim_paper_runs(p_worker_id text, p_lease_seconds integer, p_limit integer)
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
    returning deployment.run_id
  )
  select claimed.run_id, run.strategy, run.target, run.sequence, run.market_ticker, run.state
  from claimed join public.paper_runs as run on run.id = claimed.run_id;
$$;

create function public.claim_paper_runs(p_worker_id text, p_lease_seconds integer, p_limit integer)
returns table (run_id uuid, strategy jsonb, target jsonb, sequence integer, market_ticker text, state jsonb)
language plpgsql
security definer
set search_path = ''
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

create function diskari_private.record_paper_step(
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

create function public.record_paper_step(
  p_worker_id text, p_run_id uuid, p_sequence integer, p_delay_ms integer,
  p_status text, p_market_ticker text, p_state jsonb, p_activity jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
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

create function diskari_private.parse_target(value jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
  if value is null or jsonb_typeof(value) = 'null' then
    return null;
  end if;
  if jsonb_typeof(value) is distinct from 'object'
    or value ->> 'kind' not in ('series', 'market')
    or coalesce(value ->> 'ticker', '') !~ '^[A-Z0-9_-]{1,80}$'
    or coalesce(char_length(btrim(value ->> 'title')), 0) not between 1 and 160 then
    raise exception 'The Kalshi target is not valid.' using errcode = '22023';
  end if;
  return jsonb_build_object('kind', value ->> 'kind', 'ticker', value ->> 'ticker', 'title', btrim(value ->> 'title'));
end;
$$;

create function diskari_private.parse_bot(p_bot jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  bot_id text;
  draft jsonb;
  suggested text;
  target jsonb;
  source jsonb;
  messages jsonb;
  revisions jsonb := '[]'::jsonb;
  revision jsonb;
  numbers integer[] := '{}';
  number numeric;
  saved_at numeric;
  revision_target jsonb;
  item jsonb;
  result jsonb;
begin
  if jsonb_typeof(p_bot) is distinct from 'object' then
    raise exception 'The bot is not valid.' using errcode = '22023';
  end if;
  bot_id := p_bot ->> 'id';
  if bot_id is null or bot_id !~ '^[A-Za-z0-9-]{1,80}$' then
    raise exception 'Bot id is not valid.' using errcode = '22023';
  end if;
  draft := p_bot -> 'draft';
  if jsonb_typeof(draft) is distinct from 'object' then
    raise exception 'The draft is not valid.' using errcode = '22023';
  end if;
  suggested := p_bot ->> 'suggestedMarketId';
  if suggested is null or char_length(suggested) not between 1 and 80 then
    raise exception 'The market id is not valid.' using errcode = '22023';
  end if;

  if p_bot -> 'kalshiTarget' is null or jsonb_typeof(p_bot -> 'kalshiTarget') = 'null' then
    target := diskari_private.migrate_target(null, p_bot ->> 'kalshiSeries');
  else
    target := diskari_private.parse_target(p_bot -> 'kalshiTarget');
  end if;

  if p_bot -> 'source' is null or jsonb_typeof(p_bot -> 'source') = 'null' then
    source := null;
  elsif jsonb_typeof(p_bot -> 'source') is distinct from 'object'
    or char_length(coalesce(p_bot -> 'source' ->> 'exampleId', '')) not between 1 and 80
    or char_length(coalesce(p_bot -> 'source' ->> 'creator', '')) not between 1 and 80
    or char_length(coalesce(p_bot -> 'source' ->> 'name', '')) not between 1 and 80 then
    raise exception 'The bot source is not valid.' using errcode = '22023';
  else
    source := jsonb_build_object(
      'exampleId', p_bot -> 'source' ->> 'exampleId',
      'creator', p_bot -> 'source' ->> 'creator',
      'name', p_bot -> 'source' ->> 'name'
    );
  end if;

  if p_bot -> 'messages' is null or jsonb_typeof(p_bot -> 'messages') = 'null' then
    messages := null;
  elsif jsonb_typeof(p_bot -> 'messages') is distinct from 'array'
    or jsonb_array_length(p_bot -> 'messages') > 80
    or exists (
      select 1 from jsonb_array_elements(p_bot -> 'messages') as item
      where jsonb_typeof(item) is distinct from 'object'
    ) then
    raise exception 'The chat history is not valid.' using errcode = '22023';
  elsif jsonb_array_length(p_bot -> 'messages') = 0 then
    messages := null;
  else
    messages := p_bot -> 'messages';
  end if;

  if jsonb_typeof(p_bot -> 'revisions') is distinct from 'array' then
    raise exception 'Saved revisions are not valid.' using errcode = '22023';
  end if;
  for revision in select value from jsonb_array_elements(p_bot -> 'revisions')
  loop
    if jsonb_typeof(revision) is distinct from 'object'
      or jsonb_typeof(revision -> 'number') is distinct from 'number'
      or not public.valid_strategy(revision -> 'strategy') then
      raise exception 'A saved revision is not valid.' using errcode = '22023';
    end if;
    number := (revision ->> 'number')::numeric;
    if number <> trunc(number) or number <= 0 or number > 1000000 or number::integer = any(numbers) then
      raise exception 'A saved revision is not valid.' using errcode = '22023';
    end if;
    numbers := numbers || number::integer;
    if revision -> 'savedAt' is null or jsonb_typeof(revision -> 'savedAt') = 'null' then
      saved_at := 0;
    elsif jsonb_typeof(revision -> 'savedAt') is distinct from 'number' then
      raise exception 'A saved revision is not valid.' using errcode = '22023';
    else
      saved_at := (revision ->> 'savedAt')::numeric;
      if saved_at <> trunc(saved_at) or saved_at < 0 or saved_at > 9999999999999 then
        raise exception 'A saved revision is not valid.' using errcode = '22023';
      end if;
    end if;
    revision_target := diskari_private.parse_target(revision -> 'kalshiTarget');
    item := jsonb_build_object('number', number::integer, 'strategy', revision -> 'strategy', 'savedAt', trunc(saved_at)::bigint);
    if revision_target is not null then
      item := item || jsonb_build_object('kalshiTarget', revision_target);
    end if;
    revisions := revisions || jsonb_build_array(item);
  end loop;

  select coalesce(jsonb_agg(saved.item order by (saved.item ->> 'number')::integer), '[]'::jsonb) into revisions
  from jsonb_array_elements(revisions) as saved(item);

  result := jsonb_build_object('id', bot_id, 'draft', draft, 'suggestedMarketId', suggested, 'revisions', revisions);
  if target is not null then
    result := result || jsonb_build_object('kalshiTarget', target);
  end if;
  if messages is not null then
    result := result || jsonb_build_object('messages', messages);
  end if;
  if p_bot -> 'paperPromptPending' = 'true'::jsonb then
    result := result || jsonb_build_object('paperPromptPending', true);
  end if;
  if source is not null then
    result := result || jsonb_build_object('source', source);
  end if;
  return result;
end;
$$;

create function diskari_private.canonical_bot(p_user uuid, p_bot_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', bot.id,
    'draft', bot.draft,
    'suggestedMarketId', bot.suggested_market_id,
    'revisions', coalesce((
      select jsonb_agg(
        jsonb_build_object('number', revision.number, 'strategy', revision.strategy, 'savedAt', revision.saved_at)
        || case when revision.kalshi_kind is null then '{}'::jsonb else jsonb_build_object(
          'kalshiTarget', jsonb_build_object('kind', revision.kalshi_kind, 'ticker', revision.kalshi_ticker, 'title', revision.kalshi_title)
        ) end
        order by revision.number
      )
      from public.bot_revisions as revision
      where revision.user_id = bot.user_id and revision.bot_id = bot.id
    ), '[]'::jsonb)
  )
  || case when bot.kalshi_kind is null then '{}'::jsonb else jsonb_build_object(
    'kalshiTarget', jsonb_build_object('kind', bot.kalshi_kind, 'ticker', bot.kalshi_ticker, 'title', bot.kalshi_title)
  ) end
  || case when bot.messages is null then '{}'::jsonb else jsonb_build_object('messages', bot.messages) end
  || case when bot.paper_prompt_pending then jsonb_build_object('paperPromptPending', true) else '{}'::jsonb end
  || case when bot.source_example_id is null then '{}'::jsonb else jsonb_build_object('source', jsonb_build_object(
    'exampleId', bot.source_example_id, 'creator', bot.source_creator, 'name', bot.source_name
  )) end
  from public.bots as bot
  where bot.user_id = p_user and bot.id = p_bot_id
$$;

create function diskari_private.apply_bot(p_user uuid, p_bot jsonb, p_revision integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.bots as saved (
    user_id, id, position, draft, suggested_market_id,
    kalshi_kind, kalshi_ticker, kalshi_title,
    source_example_id, source_creator, source_name,
    messages, paper_prompt_pending, revision
  ) values (
    p_user,
    p_bot ->> 'id',
    (select coalesce(max(existing.position), 0) + 1 from public.bots as existing where existing.user_id = p_user),
    p_bot -> 'draft',
    p_bot ->> 'suggestedMarketId',
    p_bot -> 'kalshiTarget' ->> 'kind',
    p_bot -> 'kalshiTarget' ->> 'ticker',
    p_bot -> 'kalshiTarget' ->> 'title',
    p_bot -> 'source' ->> 'exampleId',
    p_bot -> 'source' ->> 'creator',
    p_bot -> 'source' ->> 'name',
    p_bot -> 'messages',
    coalesce(p_bot -> 'paperPromptPending' = 'true'::jsonb, false),
    p_revision
  )
  on conflict (user_id, id) do update set
    draft = excluded.draft,
    suggested_market_id = excluded.suggested_market_id,
    kalshi_kind = excluded.kalshi_kind,
    kalshi_ticker = excluded.kalshi_ticker,
    kalshi_title = excluded.kalshi_title,
    source_example_id = excluded.source_example_id,
    source_creator = excluded.source_creator,
    source_name = excluded.source_name,
    messages = excluded.messages,
    paper_prompt_pending = excluded.paper_prompt_pending,
    revision = excluded.revision;

  delete from public.bot_revisions where user_id = p_user and bot_id = p_bot ->> 'id';
  insert into public.bot_revisions (user_id, bot_id, number, strategy, kalshi_kind, kalshi_ticker, kalshi_title, saved_at)
  select p_user, p_bot ->> 'id',
    (revision ->> 'number')::integer,
    revision -> 'strategy',
    revision -> 'kalshiTarget' ->> 'kind',
    revision -> 'kalshiTarget' ->> 'ticker',
    revision -> 'kalshiTarget' ->> 'title',
    (revision ->> 'savedAt')::bigint
  from jsonb_array_elements(p_bot -> 'revisions') as revision;
end;
$$;

create function public.save_bot(p_expected_revision integer, p_bot jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  parsed jsonb;
  current_revision integer;
  next_revision integer;
begin
  if account_id is null then
    raise exception 'Sign in to save a bot.' using errcode = '42501';
  end if;
  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'The bot revision is not valid.' using errcode = '22023';
  end if;
  parsed := diskari_private.parse_bot(p_bot);
  perform pg_advisory_xact_lock(hashtextextended(account_id::text, 0));
  insert into public.bot_workspaces (user_id) values (account_id) on conflict (user_id) do nothing;

  select bot.revision into current_revision
  from public.bots as bot
  where bot.user_id = account_id and bot.id = parsed ->> 'id'
  for update;

  if found and diskari_private.canonical_bot(account_id, parsed ->> 'id') = parsed then
    return current_revision;
  end if;
  if found and current_revision is distinct from p_expected_revision then
    raise exception 'This bot was changed in another session.' using errcode = 'PT409';
  end if;
  if not found and p_expected_revision <> 0 then
    raise exception 'This bot was changed in another session.' using errcode = 'PT409';
  end if;

  -- Later statements overwrite FOUND, so capture the next revision first.
  next_revision := case when found then current_revision + 1 else 1 end;
  perform diskari_private.apply_bot(account_id, parsed, next_revision);
  return next_revision;
end;
$$;

create function public.delete_bot(p_bot_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
begin
  if account_id is null then
    raise exception 'Sign in to delete a bot.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(account_id::text, 0));
  delete from public.bots where user_id = account_id and id = p_bot_id;
  update public.bot_workspaces as workspace
  set active_bot_id = (
    select bot.id from public.bots as bot
    where bot.user_id = account_id
    order by bot.position, bot.id
    limit 1
  )
  where workspace.user_id = account_id and workspace.active_bot_id is null;
end;
$$;

create function public.set_active_bot(p_bot_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_id uuid := (select auth.uid());
  next_id text := nullif(btrim(coalesce(p_bot_id, '')), '');
begin
  if account_id is null then
    raise exception 'Sign in to choose a bot.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(account_id::text, 0));
  if next_id is not null and not exists (
    select 1 from public.bots as bot where bot.user_id = account_id and bot.id = next_id
  ) then
    raise exception 'Choose a saved bot.' using errcode = '22023';
  end if;
  insert into public.bot_workspaces (user_id, active_bot_id) values (account_id, next_id)
  on conflict (user_id) do update set active_bot_id = excluded.active_bot_id;
end;
$$;

create function public.read_bot_workspace()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when (select auth.uid()) is null then null
    when not exists (select 1 from public.bot_workspaces as workspace where workspace.user_id = (select auth.uid()))
      and not exists (select 1 from public.bots as bot where bot.user_id = (select auth.uid()))
      then null
    else jsonb_build_object(
      'version', 1,
      'activeId', coalesce(
        (
          select workspace.active_bot_id from public.bot_workspaces as workspace
          where workspace.user_id = (select auth.uid())
            and exists (
              select 1 from public.bots as bot
              where bot.user_id = workspace.user_id and bot.id = workspace.active_bot_id
            )
        ),
        (
          select bot.id from public.bots as bot
          where bot.user_id = (select auth.uid())
          order by bot.position, bot.id
          limit 1
        ),
        ''
      ),
      'bots', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', bot.id,
            'draft', bot.draft,
            'suggestedMarketId', bot.suggested_market_id,
            'syncRevision', bot.revision,
            'revisions', coalesce((
              select jsonb_agg(
                jsonb_build_object('number', revision.number, 'strategy', revision.strategy, 'savedAt', revision.saved_at)
                || case when revision.kalshi_kind is null then '{}'::jsonb else jsonb_build_object(
                  'kalshiTarget', jsonb_build_object(
                    'kind', revision.kalshi_kind, 'ticker', revision.kalshi_ticker, 'title', revision.kalshi_title
                  )
                ) end
                order by revision.number
              )
              from public.bot_revisions as revision
              where revision.user_id = bot.user_id and revision.bot_id = bot.id
            ), '[]'::jsonb)
          )
          || case when bot.kalshi_kind is null then '{}'::jsonb else jsonb_build_object(
            'kalshiTarget', jsonb_build_object('kind', bot.kalshi_kind, 'ticker', bot.kalshi_ticker, 'title', bot.kalshi_title)
          ) end
          || case when bot.messages is null then '{}'::jsonb else jsonb_build_object('messages', bot.messages) end
          || case when bot.paper_prompt_pending then jsonb_build_object('paperPromptPending', true) else '{}'::jsonb end
          || case when bot.source_example_id is null then '{}'::jsonb else jsonb_build_object('source', jsonb_build_object(
            'exampleId', bot.source_example_id, 'creator', bot.source_creator, 'name', bot.source_name
          )) end
          order by bot.position, bot.id
        )
        from public.bots as bot
        where bot.user_id = (select auth.uid())
      ), '[]'::jsonb)
    )
  end
$$;

revoke all on function public.deploy_paper_bot(text, integer), public.claim_paper_runs(text, integer, integer),
  public.record_paper_step(text, uuid, integer, integer, text, text, jsonb, jsonb),
  public.save_bot(integer, jsonb), public.delete_bot(text), public.set_active_bot(text), public.read_bot_workspace()
  from public, anon, authenticated, service_role;
grant execute on function public.deploy_paper_bot(text, integer), public.save_bot(integer, jsonb),
  public.delete_bot(text), public.set_active_bot(text), public.read_bot_workspace() to authenticated;
grant execute on function public.claim_paper_runs(text, integer, integer),
  public.record_paper_step(text, uuid, integer, integer, text, text, jsonb, jsonb) to service_role;

revoke all on all functions in schema diskari_private from public, anon, authenticated, service_role;
drop function diskari_private.migrate_draft(jsonb);
drop function diskari_private.migrate_draft_group(jsonb);
