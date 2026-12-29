begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(40);

insert into auth.users (id) values ('e1000000-0000-4000-8000-000000000001'), ('e1000000-0000-4000-8000-000000000002');
insert into diskari_private.account_plans (user_id, role) values
  ('e1000000-0000-4000-8000-000000000001', 'admin'), ('e1000000-0000-4000-8000-000000000002', 'admin');
update diskari_private.trading_config set profile = 'public' where singleton;

insert into public.bots (user_id, id, position, draft, suggested_market_id, kalshi_kind, kalshi_ticker, kalshi_title)
values ('e1000000-0000-4000-8000-000000000001', 'shared-test', 1, '{}'::jsonb, 'kxbtc15m',
  'market', 'KXBTC15M-DRAFT', 'An unpublished target');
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
select is((select revision_number from public.feed_posts where id = current_setting('diskari.test_post')::uuid),
  1, 'Publishing with returns records the strategy revision');
select is((select kalshi_target from public.feed_posts where id = current_setting('diskari.test_post')::uuid),
  '{"kind":"series","ticker":"KXBTC15M","title":"Bitcoin"}'::jsonb, 'Publishing uses the saved target even after the draft target changes');
select set_config('diskari.plain_post', (public.publish_feed_bot('owner', 'Rules', 'shared-test', 1)).id::text, true);
select is((select bot_id from public.feed_suggestion(current_setting('diskari.test_post')::uuid)), 'shared-test',
  'Publication with returns links to the author’s bot');
select is((select revision_number from public.feed_posts where id = current_setting('diskari.plain_post')::uuid),
  1, 'Publishing without returns also records the strategy revision');
select is((select kalshi_target from public.feed_posts where id = current_setting('diskari.plain_post')::uuid),
  '{"kind":"series","ticker":"KXBTC15M","title":"Bitcoin"}'::jsonb, 'A plain publication captures the saved series');
select throws_ok($$ select public.publish_feed_bot('owner', 'Stale rules', 'shared-test', 2) $$,
  '22023', null, 'Publishing rejects an unavailable revision');
select throws_ok($$ insert into public.feed_posts (author_name, body, market_id, strategy)
  values ('tester', 'fake', 'test', '{"schemaVersion":1}') $$, '42501', null, 'Clients cannot bypass server-side publication');
select throws_ok($$ insert into public.feed_posts (author_name, body, market_id, strategy, paper_return)
  values ('tester', 'fake', 'test', '{}', '{}') $$, '42501', null, 'Clients cannot supply a fabricated return');

select lives_ok($$ select public.stop_paper_bot('shared-test', gen_random_uuid()) $$, 'A stale stop can be acknowledged safely');
select is((public.bot_paper_summaries()->>'deployedCount')::int, 1, 'A stale stop leaves the current run deployed');
select public.stop_paper_bot('shared-test', current_setting('diskari.test_run')::uuid);
select is((public.bot_paper_summaries()->>'deployedCount')::int, 0, 'Undeployment updates the account count');
select is((public.bot_paper_summaries()->'bots'->'shared-test'->'returns'->'points'->-1->>2)::int,
  34, 'Undeployment preserves the most recent paper chart');

select is(public.save_bot(1, jsonb_set(
  public.read_bot_workspace() -> 'bots' -> 0, '{revisions,0,strategy,name}', '"Revised privately"'
)), 2, 'The owner can edit their bot using its expected sync revision');
select is((select strategy->>'name' from public.feed_posts where id = current_setting('diskari.plain_post')::uuid),
  'Buy YES', 'Editing the private revision leaves the feed snapshot intact');

reset role;
update public.bots set messages = '[{"id":"private","role":"user","text":"Private chat"}]'
  where user_id = 'e1000000-0000-4000-8000-000000000001' and id = 'shared-test';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e1000000-0000-4000-8000-000000000002', true);
with reply as (
  insert into public.feed_comments (post_id, author_name, body)
  values (current_setting('diskari.plain_post')::uuid, 'Reader', 'Try a lower entry price.') returning id
)
select set_config('diskari.test_reply', id::text, true) from reply;
select is((select count(*) from public.feed_suggestion(current_setting('diskari.plain_post')::uuid, current_setting('diskari.test_reply')::uuid)),
  0::bigint, 'A reply author cannot look up another account’s private bot');
select is((select count(*) from public.bots where id = 'shared-test'), 0::bigint, 'Feed readers cannot read the private bot or chat');
select is((select count(*) from public.bot_revisions where bot_id = 'shared-test'), 0::bigint, 'Feed readers cannot read private revisions');
select is((select count(*) from public.paper_runs where bot_id = 'shared-test'), 0::bigint, 'Feed readers cannot read the private runs');
select is(public.bot_paper_summaries()->'bots', '{}'::jsonb, 'Another account cannot see the bot summary');
select is(public.paper_return_snapshot('shared-test', current_setting('diskari.test_run')::uuid), null::jsonb,
  'Another account cannot read private paper observations');
select throws_ok($$ select public.publish_feed_bot_with_returns('other', 'Results', 'shared-test', 1,
  current_setting('diskari.test_run')::uuid, 33) $$, '22023', null, 'Another account cannot attach the private run');
select throws_ok($$ select public.publish_feed_bot('other', 'Rules', 'shared-test', 1) $$,
  '22023', null, 'Another account cannot publish an author’s private revision');

with repost as (
  insert into public.feed_posts (author_name, body, market_id, strategy, repost_of, original_author_name)
  values ('other', 'fabricated', 'fake', '{}', current_setting('diskari.test_post')::uuid, 'wrong author')
  returning id
)
select set_config('diskari.repost', id::text, true) from repost;
select is((select repost.paper_return from public.feed_posts as repost where repost.repost_of = current_setting('diskari.test_post')::uuid),
  (select original.paper_return from public.feed_posts as original where original.id = current_setting('diskari.test_post')::uuid),
  'A repost carries the original immutable attachment');
select set_config('diskari.public_snapshot', (public.feed_posts_by_ids(array[current_setting('diskari.repost')::uuid])
  -> 'posts' -> 0)::text, true);
select is(current_setting('diskari.public_snapshot')::jsonb ->> 'original_author_name',
  'owner', 'The feed credits the original author on a repost');
select is(current_setting('diskari.public_snapshot')::jsonb ->> 'market_id',
  'kxbtc15m', 'A repost derives its market from the original snapshot');
select is(current_setting('diskari.public_snapshot')::jsonb -> 'strategy' ->> 'name',
  'Buy YES', 'The original rules are available to another account through the feed');
select is((select count(*) from public.feed_suggestion(current_setting('diskari.repost')::uuid, current_setting('diskari.test_reply')::uuid)),
  0::bigint, 'A repost cannot be used to resolve its original author’s bot');

select is(public.save_bot(0, jsonb_build_object(
  'id', 'private-copy', 'draft', '{}'::jsonb,
  'suggestedMarketId', current_setting('diskari.public_snapshot')::jsonb ->> 'market_id',
  'kalshiTarget', current_setting('diskari.public_snapshot')::jsonb -> 'kalshi_target',
  'source', jsonb_build_object('exampleId', current_setting('diskari.repost'), 'creator', 'owner', 'name', 'Buy YES'),
  'revisions', jsonb_build_array(jsonb_build_object(
    'number', 1, 'savedAt', 0,
    'strategy', current_setting('diskari.public_snapshot')::jsonb -> 'strategy',
    'kalshiTarget', current_setting('diskari.public_snapshot')::jsonb -> 'kalshi_target'
  ))
)), 1, 'A reader can save a private copy using only the published snapshot');
select is((public.publish_feed_bot('other', 'My copy', 'private-copy', 1)).source_post_id::text,
  current_setting('diskari.test_post'), 'Publishing a legacy copy of a repost resolves its source to the original post');

select set_config('request.jwt.claim.sub', 'e1000000-0000-4000-8000-000000000001', true);
select is((select to_jsonb(suggestion) from public.feed_suggestion(current_setting('diskari.plain_post')::uuid,
  current_setting('diskari.test_reply')::uuid) as suggestion),
  '{"bot_id":"shared-test","revision_number":1,"author_name":"Reader","body":"Try a lower entry price."}'::jsonb,
  'The post author resolves the exact bot, published revision, reply text, and attribution');
select is((select body from public.feed_suggestion(current_setting('diskari.test_post')::uuid,
  current_setting('diskari.test_reply')::uuid)), null::text, 'A reply on a different post is unavailable');
select set_config('request.jwt.claim.sub', 'e1000000-0000-4000-8000-000000000002', true);
delete from public.feed_comments where id = current_setting('diskari.test_reply')::uuid;
select set_config('request.jwt.claim.sub', 'e1000000-0000-4000-8000-000000000001', true);
select is((select bot_id from public.feed_suggestion(current_setting('diskari.plain_post')::uuid,
  current_setting('diskari.test_reply')::uuid)), 'shared-test', 'A removed reply still routes to the right bot');
select is((select body from public.feed_suggestion(current_setting('diskari.plain_post')::uuid,
  current_setting('diskari.test_reply')::uuid)), null::text, 'A removed reply supplies no context');
select public.delete_bot('shared-test');
select is((select count(*) from public.feed_suggestion(current_setting('diskari.plain_post')::uuid)),
  0::bigint, 'Deleting a bot removes its private publication link');
select is((select kalshi_target from public.feed_posts where id = current_setting('diskari.plain_post')::uuid),
  '{"kind":"series","ticker":"KXBTC15M","title":"Bitcoin"}'::jsonb, 'Deleting the private bot leaves the published target intact');
select set_config('request.jwt.claim.sub', 'e1000000-0000-4000-8000-000000000002', true);
select is(public.read_bot_workspace() -> 'bots' -> 0 -> 'revisions' -> 0 -> 'strategy' ->> 'name',
  'Buy YES', 'Deleting the author’s bot leaves the private copy intact');
reset role;
select * from finish();
rollback;
