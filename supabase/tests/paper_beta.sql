begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(21);

insert into auth.users (id) values ('e0000000-0000-4000-8000-000000000001'), ('e0000000-0000-4000-8000-000000000002');
insert into diskari_private.account_plans (user_id, role) values
  ('e0000000-0000-4000-8000-000000000001', 'admin'), ('e0000000-0000-4000-8000-000000000002', 'admin');

create temporary table test_strategy as select '{
  "schemaVersion":1,"name":"Buy YES","description":"","side":"yes","contracts":5,"maxEntryCostCents":510,"cooldownMinutes":0,
  "entry":{"match":"all","conditions":[{"signal":"midpoint","operator":"gte","value":5}]},"exit":null
}'::jsonb as spec;

insert into public.bots (user_id, id, position, draft, suggested_market_id)
select account.id, bot.id, bot.position, '{}'::jsonb, 'kxbtc15m'
from (values
  ('e0000000-0000-4000-8000-000000000001'::uuid), ('e0000000-0000-4000-8000-000000000002'::uuid)
) as account(id)
cross join (values ('test-bot', 1), ('other-bot', 2)) as bot(id, position);
insert into public.bot_revisions (user_id, bot_id, number, strategy, saved_at)
select account.id, bot.id, 1, spec, 0
from test_strategy
cross join (values
  ('e0000000-0000-4000-8000-000000000001'::uuid), ('e0000000-0000-4000-8000-000000000002'::uuid)
) as account(id)
cross join (values ('test-bot'), ('other-bot')) as bot(id);
insert into public.bot_workspaces (user_id, active_bot_id)
select account.id, 'test-bot' from (values
  ('e0000000-0000-4000-8000-000000000001'::uuid), ('e0000000-0000-4000-8000-000000000002'::uuid)
) as account(id);

update diskari_private.trading_config set profile = 'public' where singleton;
select is(public.trading_profile(), 'public', 'The public profile is reported to clients');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000001', true);
select throws_ok($$ select public.start_beta_paper_run(2000000, 'test-bot', 1) $$,
  '42501', 'This operation is unavailable on this trading profile.', 'Public accounts cannot enroll in a beta round');
reset role;

update diskari_private.trading_config set profile = 'beta' where singleton;
-- Pin the server clock inside this transaction so the enrollment tests can hit exact boundaries.
create or replace function public.beta_paper_clock()
returns bigint language sql security definer set search_path = ''
as $$ select current_setting('diskari.beta_test_clock')::bigint $$;
select set_config('diskari.beta_test_clock', '1800000819999', true);

set local role authenticated;
select throws_ok($$ select public.deploy_paper_bot('test-bot', 1) $$,
  '42501', 'This operation is unavailable on this trading profile.', 'Beta accounts cannot deploy to public markets');
select throws_ok($$ select public.start_beta_paper_run(1999999, 'test-bot', 1) $$,
  '22023', 'That round has ended. Confirm the current round.', 'A stale start cannot enter the current round');
select throws_ok($$ select public.start_beta_paper_run(2000000, 'test-bot', 2) $$,
  '22023', 'Sync the latest saved strategy before running it.', 'The revision must be saved');
select lives_ok($$ select public.start_beta_paper_run(2000000, 'test-bot', 1) $$, 'Enrollment is open while two ticks remain');
reset role;
select is((select next_tick from public.beta_paper_runs where round = 2000000), 82, 'The first evaluation is strictly after the join');

select set_config('diskari.beta_test_clock', '1800000820000', true);
set local role authenticated;
select is(
  public.start_beta_paper_run(2000000, 'test-bot', 1),
  (select id from public.beta_paper_runs where round = 2000000),
  'Retrying the same start returns the original run after the cutoff'
);
select throws_ok($$ select public.start_beta_paper_run(2000000, 'other-bot', 1) $$,
  '23505', 'A strategy is already running for this round.', 'A second bot cannot spend another starting balance');
select is((select cash from public.beta_paper_runs where round = 2000000), 10000000::bigint, 'The run starts with $1,000');
select set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000002', true);
select throws_ok($$ select public.start_beta_paper_run(2000000, 'test-bot', 1) $$,
  '22023', 'Enrollment has closed. Try the next round.', 'A new enrollment is rejected at the exact cutoff');
reset role;

update public.beta_paper_runs set next_at = now() - interval '1 minute' where round = 2000000;
set local role service_role;
select throws_ok($$ select * from public.claim_paper_runs('public-worker', 30, 1) $$,
  '42501', 'This operation is unavailable on this trading profile.', 'A public worker cannot claim runs on beta');
select is((select count(*) from public.claim_beta_paper_runs('worker-a', 30, 1)), 1::bigint, 'One worker leases the due run');
select is((select count(*) from public.claim_beta_paper_runs('worker-b', 30, 1)), 0::bigint, 'Another worker cannot claim that lease');
select ok(public.record_beta_paper_batch('worker-a', (select id from public.beta_paper_runs where round = 2000000), 82, 84,
  '{"cash":10029000}', '[{"tick":83,"trade":{"price":4000},"cash_after":9979000}]', 'yes'), 'Commit writes the checkpoint, fill, and outcome');
select ok(not public.record_beta_paper_batch('worker-a', (select id from public.beta_paper_runs where round = 2000000), 82, 84,
  '{"cash":10029000}', '[]', 'yes'), 'A retry cannot apply the same batch twice');
reset role;

delete from public.bots where user_id = 'e0000000-0000-4000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000001', true);
select is((select count(*) from public.beta_paper_fills), 1::bigint, 'The owner can see fills after the bot is removed');
select is((select cash from public.beta_paper_runs where round = 2000000), 10029000::bigint, 'The owner can see settled cash');
select set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000002', true);
select is((select count(*) from public.beta_paper_runs), 0::bigint, 'Other accounts cannot see the run');
select is((select count(*) from public.beta_paper_fills), 0::bigint, 'Other accounts cannot see its fills');
reset role;
set local role anon;
select throws_ok($$ select public.start_beta_paper_run(2000000, 'test-bot', 1) $$,
  '42501', null, 'Anonymous users cannot start paper runs');
reset role;

select * from finish();
rollback;
