begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

insert into auth.users (id) values
  ('a7000000-0000-4000-8000-000000000001'),
  ('a7000000-0000-4000-8000-000000000002');
insert into diskari_private.account_plans (user_id, role) values
  ('a7000000-0000-4000-8000-000000000002', 'admin');
update diskari_private.trading_config set profile = 'public' where singleton;

create temporary table test_strategy as select '{
  "schemaVersion":1,"name":"Judge CPI","description":"","side":"higher","contracts":5,"maxEntryCostCents":510,"cooldownMinutes":0,
  "entry":{"match":"all","conditions":[{"signal":"midpoint","operator":"gte","value":5}]},"exit":null,
  "agent":{"brief":"Weigh the print.","minEdgeCents":8}
}'::jsonb as spec;

insert into public.bot_workspaces (user_id, workspace)
select user_id, jsonb_build_object('version', 1, 'activeId', 'agent-bot', 'bots', jsonb_build_array(jsonb_build_object(
  'id', 'agent-bot', 'kalshiSeries', 'KXBTC15M', 'revisions', jsonb_build_array(jsonb_build_object(
    'number', 1, 'strategy', spec
  ))
))) from test_strategy
cross join (values
  ('a7000000-0000-4000-8000-000000000001'::uuid),
  ('a7000000-0000-4000-8000-000000000002'::uuid)
) as accounts(user_id);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a7000000-0000-4000-8000-000000000001', true);
select ok(public.select_account_plan('trial')->>'trialStartedAt' is not null, 'The member starts a trial');
select is(public.account_plan()->>'activePlan', null, 'A trial has no paid plan');
select throws_ok($$ select public.deploy_paper_bot('agent-bot', 1) $$, '42501',
  'The agent is included with the 10-bot plan.', 'A trial cannot deploy an agent bot');
reset role;

update diskari_private.account_plans set active_plan = 'five_bots'
where user_id = 'a7000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a7000000-0000-4000-8000-000000000001', true);
select throws_ok($$ select public.deploy_paper_bot('agent-bot', 1) $$, '42501',
  'The agent is included with the 10-bot plan.', 'The 5-bot plan cannot deploy an agent bot');
reset role;

update diskari_private.account_plans set active_plan = 'ten_bots'
where user_id = 'a7000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a7000000-0000-4000-8000-000000000001', true);
select lives_ok($$ select public.deploy_paper_bot('agent-bot', 1) $$, 'The 10-bot plan can deploy an agent bot');
reset role;
set local role service_role;
select is((select agent_allowed from public.claim_paper_runs('agent-access-worker', 30, 100)
  where run_id = (select id from public.paper_runs where user_id = 'a7000000-0000-4000-8000-000000000001')),
  true, 'The worker may ask the agent for a 10-bot run');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a7000000-0000-4000-8000-000000000002', true);
select lives_ok($$ select public.deploy_paper_bot('agent-bot', 1) $$, 'An admin can deploy an agent bot');
reset role;
set local role service_role;
select is((select agent_allowed from public.claim_paper_runs('agent-access-worker', 30, 100)
  where run_id = (select id from public.paper_runs where user_id = 'a7000000-0000-4000-8000-000000000002')),
  true, 'The worker may ask the agent for an admin run');
reset role;

select * from finish();
rollback;
