begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

select hasnt_table('public', 'todos', 'The connection demo table is gone');
select hasnt_table('public', 'paper_sessions', 'Synthetic paper sessions are gone');
select hasnt_table('public', 'user_kalshi_credentials', 'Personal Kalshi keys are gone');
select hasnt_column('public', 'bot_workspaces', 'workspace', 'The account document is no longer one JSON blob');
select hasnt_column('public', 'bot_deployments', 'strategy', 'A deployment no longer stores the running strategy');
select hasnt_column('public', 'bot_deployments', 'market_id', 'Synthetic market ids are gone from deployments');
select has_column('public', 'paper_runs', 'strategy', 'Each paper run keeps its strategy snapshot');

insert into auth.users (id) values ('e2000000-0000-4000-8000-000000000001');
insert into diskari_private.account_plans (user_id, role) values ('e2000000-0000-4000-8000-000000000001', 'admin');
update diskari_private.trading_config set profile = 'public' where singleton;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e2000000-0000-4000-8000-000000000001', true);
select throws_ok($$ insert into public.bots (user_id, id, position, draft, suggested_market_id)
  values ('e2000000-0000-4000-8000-000000000001', 'direct', 1, '{}', 'kxbtc15m') $$,
  '42501', null, 'Clients save bots through save_bot');

select is(public.save_bot(0, '{
  "id":"alpha","suggestedMarketId":"kxbtc15m","draft":{"schemaVersion":1},
  "kalshiSeries":"KXBTC15M",
  "revisions":[{"number":1,"savedAt":0,"strategy":{
    "schemaVersion":1,"name":"Buy YES","description":"","side":"yes","contracts":5,"maxEntryCostCents":510,"cooldownMinutes":0,
    "entry":{"match":"all","conditions":[{"signal":"midpoint","operator":"gte","value":5}]},"exit":null
  }}]
}'::jsonb), 1, 'A new bot starts at revision 1');
select is(public.save_bot(0, '{
  "id":"beta","suggestedMarketId":"kxbtc15m","draft":{"schemaVersion":1},
  "revisions":[{"number":1,"savedAt":0,"strategy":{
    "schemaVersion":1,"name":"Other","description":"","side":"no","contracts":1,"maxEntryCostCents":100,"cooldownMinutes":0,
    "entry":{"match":"all","conditions":[{"signal":"spread","operator":"lte","value":2}]},"exit":null
  }}]
}'::jsonb), 1, 'A second bot has its own revision');
select is(public.save_bot(1, '{
  "id":"alpha","suggestedMarketId":"kxbtc15m","draft":{"schemaVersion":1,"name":"edited"},
  "kalshiTarget":{"kind":"series","ticker":"KXBTC15M","title":"Bitcoin"},
  "messages":[{"id":"one","role":"user","text":"Update the entry rule."}],
  "revisions":[{"number":1,"savedAt":0,"strategy":{
    "schemaVersion":1,"name":"Buy YES","description":"","side":"yes","contracts":5,"maxEntryCostCents":510,"cooldownMinutes":0,
    "entry":{"match":"all","conditions":[{"signal":"midpoint","operator":"gte","value":5}]},"exit":null
  }}]
}'::jsonb), 2, 'Editing one bot leaves the other revision alone');
select is((select messages -> 0 ->> 'text' from public.bots where id = 'alpha'), 'Update the entry rule.',
  'Saving a bot with revisions validates and persists its chat history');
select is((select revision from public.bots where id = 'beta'), 1, 'The untouched bot stays at revision 1');
select is(public.save_bot(1, '{
  "id":"alpha","suggestedMarketId":"kxbtc15m","draft":{"schemaVersion":1,"name":"edited"},
  "kalshiTarget":{"kind":"series","ticker":"KXBTC15M","title":"Bitcoin"},
  "messages":[{"id":"one","role":"user","text":"Update the entry rule."}],
  "revisions":[{"number":1,"savedAt":0,"strategy":{
    "schemaVersion":1,"name":"Buy YES","description":"","side":"yes","contracts":5,"maxEntryCostCents":510,"cooldownMinutes":0,
    "entry":{"match":"all","conditions":[{"signal":"midpoint","operator":"gte","value":5}]},"exit":null
  }}]
}'::jsonb), 2, 'A lost save response can be retried without a new revision');
select throws_ok($$ select public.save_bot(1, '{
  "id":"alpha","suggestedMarketId":"kxbtc15m","draft":{"schemaVersion":1,"name":"stale"},
  "revisions":[]
}'::jsonb) $$, 'PT409', null, 'A stale bot revision is rejected');

select set_config('diskari.test_run', public.deploy_paper_bot('alpha', 1)::text, true);
select is((select strategy ->> 'name' from public.paper_runs where id = current_setting('diskari.test_run')::uuid),
  'Buy YES', 'The run stores the strategy it started with');
select public.delete_bot('alpha');
select is((select status from public.bot_deployments where bot_id = 'alpha'), 'stopped', 'Deleting a bot stops its deployment');
select is((select status from public.paper_runs where id = current_setting('diskari.test_run')::uuid), 'stopped', 'Deleting a bot stops its run');
reset role;

select * from finish();
rollback;
