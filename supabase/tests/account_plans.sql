begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

insert into auth.users (id) values ('a6000000-0000-4000-8000-000000000001'), ('a6000000-0000-4000-8000-000000000002');
insert into diskari_private.account_plans (user_id, role) values ('a6000000-0000-4000-8000-000000000002', 'admin');
update diskari_private.trading_config set profile = 'public' where singleton;

create temporary table test_strategy as select ' {
  "schemaVersion":1,"name":"Buy YES","description":"","side":"yes","contracts":5,"maxEntryCostCents":510,"cooldownMinutes":0,
  "entry":{"match":"all","conditions":[{"signal":"midpoint","operator":"gte","value":5}]},"exit":null
}'::jsonb as spec;

insert into public.bots (user_id, id, position, draft, suggested_market_id, kalshi_kind, kalshi_ticker, kalshi_title)
select 'a6000000-0000-4000-8000-000000000001', bot.id, bot.position, '{}'::jsonb, 'kxbtc15m', 'series', 'KXBTC15M', 'Bitcoin'
from (values ('first', 1), ('second', 2)) as bot(id, position);
insert into public.bot_revisions (user_id, bot_id, number, strategy, saved_at)
select 'a6000000-0000-4000-8000-000000000001', bot.id, 1, spec, 0
from test_strategy
cross join (values ('first'), ('second')) as bot(id);
insert into public.bot_workspaces (user_id, active_bot_id)
values ('a6000000-0000-4000-8000-000000000001', 'first');
insert into public.feed_posts (user_id, author_name, body, market_id, strategy)
select 'a6000000-0000-4000-8000-000000000002', 'admin', 'A shared bot', 'test-market', spec from test_strategy;

set local role anon;
select throws_ok($$ select public.select_account_plan('trial') $$, '42501', null, 'Anonymous requests cannot start a trial');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a6000000-0000-4000-8000-000000000001', true);
select is(public.account_plan()->>'role', 'member', 'New accounts default to member');
select ok(not public.has_workspace_access(), 'Unselected accounts have no workspace access');
select throws_ok($$ select public.select_account_plan('admin') $$, '22023', 'Choose an available plan.', 'A member cannot assign the admin role');
select is(public.select_account_plan('ten_bots')->>'requestedPlan', 'ten_bots', 'A paid preference is saved');
select is(public.account_plan()->>'trialStartedAt', null, 'Paid interest does not start a trial');
select ok(not public.has_workspace_access(), 'A paid request does not grant access');
select is((select count(*) from public.feed_posts), 0::bigint, 'New members cannot read the feed');
select ok(public.select_account_plan('trial')->>'trialStartedAt' is not null, 'A trial starts after the account chooses it');
select ok(public.has_workspace_access(), 'The active trial grants access');
select is((select count(*) from public.feed_posts where market_id = 'test-market'), 1::bigint, 'Trial members can access the feed');
select is((public.account_plan()->>'trialEndsAt')::timestamptz - (public.account_plan()->>'trialStartedAt')::timestamptz,
  interval '168 hours', 'The trial lasts exactly seven days');
select is(public.select_account_plan('trial')->>'trialEndsAt', public.account_plan()->>'trialEndsAt', 'A repeated choice preserves the deadline');
select lives_ok($$ select public.deploy_paper_bot('first', 1) $$, 'A member can deploy one bot during the trial');
select is(public.deploy_paper_bot('first', 1),
  (select run_id from public.bot_deployments where bot_id = 'first'), 'Retrying the first deployment keeps the same run');
select throws_ok($$ select public.deploy_paper_bot('second', 1) $$, '42501',
  'The free trial allows one deployed bot. Stop the active bot before deploying another.', 'A second deployed bot is blocked');
reset role;

update diskari_private.account_plans set trial_started_at = now() - interval '169 hours', trial_ends_at = now() - interval '1 hour'
where user_id = 'a6000000-0000-4000-8000-000000000001';
set local role authenticated;
select ok(not public.has_workspace_access(), 'The expired trial no longer grants access');
select is((select count(*) from public.feed_posts), 0::bigint, 'Expired trials cannot read the feed');
select is(public.select_account_plan('trial')->>'trialEndsAt', public.account_plan()->>'trialEndsAt', 'The expired trial cannot restart');
select throws_ok($$ select public.deploy_paper_bot('first', 1) $$, '42501',
  'An active plan is required to deploy a bot.', 'Expired trials cannot deploy');
reset role;
set local role service_role;
select is((select count(*) from public.claim_paper_runs('trial-test-worker', 30, 100)
  where run_id = (select id from public.paper_runs where user_id = 'a6000000-0000-4000-8000-000000000001')),
  0::bigint, 'The worker does not claim the expired trial deployment');
reset role;
select is((select status from public.paper_runs where user_id = 'a6000000-0000-4000-8000-000000000001'), 'stopped', 'The expired deployment is stopped');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a6000000-0000-4000-8000-000000000002', true);
select ok(public.has_workspace_access(), 'An admin bypasses trial selection');
select is(public.select_account_plan('trial')->>'role', 'admin', 'Plan selection leaves admin access intact');
reset role;

select * from finish();
rollback;
