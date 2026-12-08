begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

insert into auth.users (id) values ('e1000000-0000-4000-8000-000000000001'), ('e1000000-0000-4000-8000-000000000002');
insert into diskari_private.account_plans (user_id, role) values
  ('e1000000-0000-4000-8000-000000000001', 'admin'), ('e1000000-0000-4000-8000-000000000002', 'admin');
update diskari_private.trading_config set profile = 'public' where singleton;

insert into public.bots (user_id, id, position, draft, suggested_market_id)
values ('e1000000-0000-4000-8000-000000000001', 'shared-test', 1, '{}'::jsonb, 'kxbtc15m');
insert into public.bot_revisions (user_id, bot_id, number, strategy, kalshi_kind, kalshi_ticker, kalshi_title, saved_at)
values ('e1000000-0000-4000-8000-000000000001', 'shared-test', 1, '{
  "schemaVersion":1,"name":"Buy YES","description":"","side":"yes","contracts":5,"maxEntryCostCents":510,"cooldownMinutes":0,
  "entry":{"match":"all","conditions":[{"signal":"midpoint","operator":"gte","value":5}]},"exit":null
}'::jsonb, 'series', 'KXBTC15M', 'Bitcoin', 0);
insert into public.bot_workspaces (user_id, active_bot_id)
values ('e1000000-0000-4000-8000-000000000001', 'shared-test');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e1000000-0000-4000-8000-000000000001', true);
select set_config('diskari.test_run', public.deploy_paper_bot('shared-test', 1)::text, true);
reset role;

insert into public.paper_activity (user_id, bot_id, run_id, sequence, observed_at, market_ticker, market_side, market_percent, return_percent)
select 'e1000000-0000-4000-8000-000000000001', 'shared-test', current_setting('diskari.test_run')::uuid, sample,
  '2026-12-04 12:00:00+00'::timestamptz + sample * interval '1 minute', 'KXBTC15M', 'yes', 50, sample / 100.0
from generate_series(1, 34) as sample;

set local role authenticated;
select is((public.bot_paper_summaries()->>'deployedCount')::int, 1, 'One bot is deployed');
select is(jsonb_array_length(public.bot_paper_summaries()->'bots'->'shared-test'->'returns'->'points'), 32, 'Chart is bounded per bot');
select is((public.paper_return_snapshot('shared-test', current_setting('diskari.test_run')::uuid, 33)->'points'->-1->>2)::int,
  33, 'Share captures the displayed observation');

select set_config('diskari.test_post', (public.publish_feed_bot_with_returns('owner', 'Results', 'shared-test', 1,
  current_setting('diskari.test_run')::uuid, 33)).id::text, true);
select is((select paper_return->'points'->-1->>2 from public.feed_posts where id = current_setting('diskari.test_post')::uuid),
  '33', 'Feed post contains the selected snapshot');
select throws_ok($$ insert into public.feed_posts (author_name, body, market_id, strategy, paper_return)
  values ('tester', 'fake', 'test', '{}', '{}') $$, '42501', null, 'Clients cannot supply a fabricated return');

select lives_ok($$ select public.stop_paper_bot('shared-test', gen_random_uuid()) $$, 'A stale stop can be acknowledged safely');
select is((public.bot_paper_summaries()->>'deployedCount')::int, 1, 'A stale stop leaves the current run deployed');
select public.stop_paper_bot('shared-test', current_setting('diskari.test_run')::uuid);
select is((public.bot_paper_summaries()->>'deployedCount')::int, 0, 'Undeployment updates the account count');
select is((public.bot_paper_summaries()->'bots'->'shared-test'->'returns'->'points'->-1->>2)::int,
  34, 'Undeployment preserves the most recent paper chart');

select set_config('request.jwt.claim.sub', 'e1000000-0000-4000-8000-000000000002', true);
select is(public.bot_paper_summaries()->'bots', '{}'::jsonb, 'Another account cannot see the bot summary');
select is(public.paper_return_snapshot('shared-test', current_setting('diskari.test_run')::uuid), null::jsonb,
  'Another account cannot read private paper observations');
select throws_ok($$ select public.publish_feed_bot_with_returns('other', 'Results', 'shared-test', 1,
  current_setting('diskari.test_run')::uuid, 33) $$, '22023', null, 'Another account cannot attach the private run');

insert into public.feed_posts (author_name, body, market_id, strategy, repost_of, original_author_name)
select 'other', body, market_id, strategy, id, author_name from public.feed_posts where id = current_setting('diskari.test_post')::uuid;
select is((select repost.paper_return from public.feed_posts as repost where repost.repost_of = current_setting('diskari.test_post')::uuid),
  (select original.paper_return from public.feed_posts as original where original.id = current_setting('diskari.test_post')::uuid),
  'A repost carries the original immutable attachment');
reset role;
select * from finish();
rollback;
