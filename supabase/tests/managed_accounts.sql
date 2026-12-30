begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);

insert into auth.users (id, email) values
  ('ae000000-0000-4000-8000-000000000001', 'operator@example.test'),
  ('ae000000-0000-4000-8000-000000000002', 'member@example.test');
insert into diskari_private.account_plans (user_id, role, active_plan) values
  ('ae000000-0000-4000-8000-000000000001', 'admin', null),
  ('ae000000-0000-4000-8000-000000000002', 'member', 'five_bots');

select throws_ok($$
  insert into auth.users (id, email, raw_app_meta_data) values (
    'ae000000-0000-4000-8000-000000000003', 'market-lab@example.test',
    '{"diskari_managed_by":"ae000000-0000-4000-8000-000000000002"}'
  )
$$, '42501', 'Diskari Admin access is required.', 'Provisioning verifies the creator’s role');

insert into auth.users (id, email, raw_user_meta_data) values (
  'ae000000-0000-4000-8000-000000000003', 'market-lab@example.test',
  '{"diskari_managed_by":"ae000000-0000-4000-8000-000000000001"}'
);
select is((select count(*) from diskari_private.managed_accounts
  where user_id = 'ae000000-0000-4000-8000-000000000003'), 0::bigint,
  'User-editable Auth metadata cannot create a managed account');

update auth.users set raw_app_meta_data = '{"diskari_managed_by":"ae000000-0000-4000-8000-000000000001"}'
where id = 'ae000000-0000-4000-8000-000000000003';
update auth.users set raw_app_meta_data = raw_app_meta_data || '{"provider":"email"}'::jsonb
where id = 'ae000000-0000-4000-8000-000000000003';
select is((select count(*) from diskari_private.managed_accounts
  where user_id = 'ae000000-0000-4000-8000-000000000003'), 1::bigint,
  'Auth Admin metadata registers the account once even if Auth updates it again');
insert into diskari_private.account_plans (user_id, active_plan)
values ('ae000000-0000-4000-8000-000000000003', 'five_bots');

insert into public.bots (user_id, id, position, draft, suggested_market_id, kalshi_kind, kalshi_ticker, kalshi_title) values
  ('ae000000-0000-4000-8000-000000000002', 'outside-bot', 1, '{}', 'game-total', 'series', 'KXBTC15M', 'Bitcoin'),
  ('ae000000-0000-4000-8000-000000000003', 'market-bot', 1, '{}', 'game-total', 'series', 'KXBTC15M', 'Bitcoin'),
  ('ae000000-0000-4000-8000-000000000003', 'agent-bot', 2, '{}', 'game-total', 'series', 'KXBTC15M', 'Bitcoin');
insert into public.bot_revisions (user_id, bot_id, number, strategy, saved_at)
select user_id, id, 1, '{
  "schemaVersion":1,"name":"Market bot","description":"","side":"yes","contracts":5,"maxEntryCostCents":510,"cooldownMinutes":0,
  "entry":{"match":"all","conditions":[{"signal":"midpoint","operator":"gte","value":5}]},"exit":null
}'::jsonb || case when id = 'agent-bot' then '{"agent":{"brief":"Check the market.","minEdgeCents":8}}'::jsonb
  else '{"agent":null}'::jsonb end, 0
from public.bots where user_id::text like 'ae000000-0000-4000-8000-%';

set local role authenticated;
select set_config('request.jwt.claim.sub', 'ae000000-0000-4000-8000-000000000002', true);
select throws_ok($$ select public.managed_accounts() $$, '42501',
  'Diskari Admin access is required.', 'Members cannot list managed accounts');
select throws_ok($$ select public.set_managed_codex_grant('ae000000-0000-4000-8000-000000000003', true) $$, '42501',
  'Diskari Admin access is required.', 'Members cannot issue grants');
select throws_ok($$ select public.managed_codex_action('invalid', 'list_bots') $$, '42501', null,
  'The delegated RPC requires the server role');
select set_config('request.jwt.claim.sub', 'ae000000-0000-4000-8000-000000000001', true);
select is(public.managed_accounts() -> 0 ->> 'email', 'market-lab@example.test', 'Admins see the new account');
select throws_ok($$ select public.set_managed_codex_grant('ae000000-0000-4000-8000-000000000002', true) $$, '22023',
  'That managed account is unavailable.', 'An ordinary account cannot receive a managed grant');

do $$ begin
  perform set_config('diskari.managed_test_token',
    public.set_managed_codex_grant('ae000000-0000-4000-8000-000000000003', true) ->> 'token', true);
end $$;

set local role service_role;
select is(public.managed_codex_action(current_setting('diskari.managed_test_token'), 'account') ->> 'authorName',
  'market-lab', 'Delegated author uses the same account name as the clients');
select is(jsonb_array_length(public.managed_codex_action(current_setting('diskari.managed_test_token'), 'list_bots') -> 'bots'), 2,
  'Tool discovery lists only the managed account’s saved bots');

select set_config('diskari.managed_publish', '{"botId":"market-bot","revisionNumber":1,
  "requestId":"ae100000-0000-4000-8000-000000000001","body":"First update"}', true);
select throws_ok($$ select public.managed_codex_action(current_setting('diskari.managed_test_token'), 'publish',
  jsonb_set(current_setting('diskari.managed_publish')::jsonb, '{botId}', '"outside-bot"')) $$, '22023',
  'Sync the latest saved strategy before posting.', 'A grant cannot publish a bot owned by a different account');
select throws_ok($$ select public.managed_codex_action(current_setting('diskari.managed_test_token'), 'publish',
  jsonb_set(current_setting('diskari.managed_publish')::jsonb, '{revisionNumber}', '2')) $$, '22023',
  'Sync the latest saved strategy before posting.', 'The published revision must match the saved bot');
select set_config('diskari.managed_post', (public.managed_codex_action(current_setting('diskari.managed_test_token'),
  'publish', current_setting('diskari.managed_publish')::jsonb) ->> 'postId'), true);
select is(public.managed_codex_action(current_setting('diskari.managed_test_token'),
  'publish', current_setting('diskari.managed_publish')::jsonb) ->> 'postId',
  current_setting('diskari.managed_post'), 'A retried publish returns the original post');
select throws_ok($$ select public.managed_codex_action(current_setting('diskari.managed_test_token'), 'publish',
  jsonb_set(current_setting('diskari.managed_publish')::jsonb, '{body}', '"Different update"')) $$, '23505',
  'This request ID already belongs to a different publication.', 'Reusing a request ID cannot edit the post');
select is((select author_name from public.feed_posts where id = current_setting('diskari.managed_post')::uuid),
  'market-lab', 'The public post is attributed to the managed account');
select is((select count(*) from public.feed_posts where user_id = 'ae000000-0000-4000-8000-000000000003'),
  1::bigint, 'The retry leaves just one post');

select throws_ok($$ select public.managed_codex_action(current_setting('diskari.managed_test_token'), 'deploy',
  '{"botId":"agent-bot","revisionNumber":1}') $$, '42501', 'The agent is included with the 10-bot plan.',
  'Delegated deployment respects plan entitlements');
select set_config('diskari.managed_run', (public.managed_codex_action(current_setting('diskari.managed_test_token'), 'deploy',
  '{"botId":"market-bot","revisionNumber":1}') ->> 'runId'), true);
select ok(exists (select 1 from public.claim_paper_runs('managed-account-test', 30, 100)
  where run_id = current_setting('diskari.managed_run')::uuid), 'The existing worker can claim the managed run');
select is(public.managed_codex_action(current_setting('diskari.managed_test_token'), 'stop',
  jsonb_build_object('botId', 'market-bot', 'runId', current_setting('diskari.managed_run'))) ->> 'runStatus',
  'stopped', 'The exact run stops and the response reports its actual status');
select throws_ok($$ select public.managed_codex_action(current_setting('diskari.managed_test_token'), 'stop',
  jsonb_build_object('botId', 'outside-bot', 'runId', current_setting('diskari.managed_run'))) $$, '22023',
  'That paper run is unavailable on this account.', 'Stop checks both the account and the requested bot');

reset role;
select is((select count(*) from diskari_private.managed_codex_actions where user_id = 'ae000000-0000-4000-8000-000000000003'),
  3::bigint, 'Successful mutations have private audit entries and retries have one entry');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'ae000000-0000-4000-8000-000000000001', true);
do $$ begin
  perform set_config('diskari.managed_replacement_token',
    public.set_managed_codex_grant('ae000000-0000-4000-8000-000000000003', true) ->> 'token', true);
end $$;
set local role service_role;
select throws_ok($$ select public.managed_codex_action(current_setting('diskari.managed_test_token'), 'account') $$, '28000',
  'The Codex grant is invalid or revoked.', 'Replacing a grant immediately invalidates its previous token');
select is(public.managed_codex_action(current_setting('diskari.managed_replacement_token'),
  'publish', current_setting('diskari.managed_publish')::jsonb) ->> 'postId',
  current_setting('diskari.managed_post'), 'A publish retry remains safe after a grant rotates');
reset role;
update diskari_private.trading_config set profile = 'beta' where singleton;
create or replace function public.beta_paper_clock()
returns bigint language sql security definer set search_path = ''
as $$ select 1800000010000::bigint $$;
set local role service_role;
select is(public.managed_codex_action(current_setting('diskari.managed_replacement_token'), 'list_bots') ->> 'currentRound',
  '2000000', 'Beta discovery reports the server’s current round');
select ok((public.managed_codex_action(current_setting('diskari.managed_replacement_token'), 'join_round',
  '{"botId":"market-bot","revisionNumber":1,"round":2000000}') ->> 'runId')::uuid is not null,
  'A managed account can join a beta paper round with its saved revision');
select throws_ok($$ select public.managed_codex_action(current_setting('diskari.managed_replacement_token'),
  'publish', current_setting('diskari.managed_publish')::jsonb) $$, '42501',
  'This operation is unavailable on this trading profile.', 'The beta grant cannot publish to the Feed');

set local role authenticated;
select is(public.set_managed_codex_grant('ae000000-0000-4000-8000-000000000003', false) ->> 'grantedAt',
  null, 'An admin can explicitly revoke access');
set local role service_role;
select throws_ok($$ select public.managed_codex_action(current_setting('diskari.managed_replacement_token'), 'account') $$, '28000',
  'The Codex grant is invalid or revoked.', 'The revoked token can no longer call MCP actions');
reset role;

select * from finish();
rollback;
