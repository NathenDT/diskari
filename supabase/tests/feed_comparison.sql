begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

insert into auth.users (id) values ('a2700000-0000-4000-8000-000000000001'), ('a2700000-0000-4000-8000-000000000002');
insert into diskari_private.account_plans (user_id, role)
select id, 'admin' from auth.users where id::text like 'a2700000-0000-4000-8000-%';

select set_config('diskari.original', '{
  "schemaVersion": 1, "name": "Original rules", "description": "", "side": "yes",
  "contracts": 5, "maxEntryCostCents": 510, "cooldownMinutes": 0,
  "entry": {"match": "all", "conditions": [{"signal": "midpoint", "operator": "gte", "value": 5}]},
  "exit": null, "agent": null
}', true);
select set_config('diskari.tested', jsonb_set(current_setting('diskari.original')::jsonb, '{contracts}', '7')::text, true);
select set_config('diskari.replay', '{
  "dataset": "sample-v1", "marketId": "rate-decision", "from": 1742407200000, "to": 1742414580000,
  "cash": 1000000, "fee": 200
}', true);
insert into public.feed_posts (id, user_id, author_name, body, market_id, strategy)
values ('f2700000-0000-4000-8000-000000000001', 'a2700000-0000-4000-8000-000000000001',
  'source author', 'Starting point', 'rate-decision', current_setting('diskari.original')::jsonb);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a2700000-0000-4000-8000-000000000002', true);
select public.save_bot(0, jsonb_build_object(
  'id', 'comparison-bot', 'draft', '{}'::jsonb, 'suggestedMarketId', 'rate-decision',
  'source', '{"exampleId":"f2700000-0000-4000-8000-000000000001","creator":"cached author","name":"Original rules"}'::jsonb,
  'revisions', jsonb_build_array(
    jsonb_build_object('number', 1, 'savedAt', 0, 'strategy', current_setting('diskari.original')::jsonb),
    jsonb_build_object('number', 2, 'savedAt', 1, 'strategy', current_setting('diskari.tested')::jsonb),
    jsonb_build_object('number', 3, 'savedAt', 2, 'strategy', jsonb_set(current_setting('diskari.original')::jsonb, '{contracts}', '9'))
  )
));
reset role;
update public.bots set messages = '[{"id":"private","role":"user","text":"Private chat"}]'
where id = 'comparison-bot' and user_id = 'a2700000-0000-4000-8000-000000000002';
set local role authenticated;

create function pg_temp.publish_comparison(replay jsonb, tested jsonb default current_setting('diskari.tested')::jsonb)
returns public.feed_posts language sql security invoker as $$
  select public.publish_feed_comparison('tester', '', 'comparison-bot', 2, 'f2700000-0000-4000-8000-000000000001',
    tested, current_setting('diskari.original')::jsonb, replay)
$$;

select throws_ok($$ select pg_temp.publish_comparison(current_setting('diskari.replay')::jsonb, current_setting('diskari.original')::jsonb) $$,
  '22023', null, 'Publication rejects a tested strategy that differs from the saved revision');
select throws_ok($$ select pg_temp.publish_comparison(current_setting('diskari.replay')::jsonb || '{"marketId":"private-csv"}') $$,
  '22023', null, 'Publication rejects private datasets even through the RPC');
select throws_ok($$ select pg_temp.publish_comparison(current_setting('diskari.replay')::jsonb || '{"netPnl":9001}') $$,
  '22023', null, 'Publication rejects client-supplied results');
select set_config('diskari.comparison_post', (pg_temp.publish_comparison(current_setting('diskari.replay')::jsonb)).id::text, true);
select is((select revision_number from public.feed_posts where id = current_setting('diskari.comparison_post')::uuid),
  2, 'The post captures the tested revision even when a newer revision exists');
select is((select strategy from public.feed_posts where id = current_setting('diskari.comparison_post')::uuid),
  current_setting('diskari.tested')::jsonb, 'The published strategy is the tested snapshot');
select is((select follow_up from public.feed_posts where id = current_setting('diskari.comparison_post')::uuid),
  jsonb_build_object('sourceCreator', 'source author', 'originalStrategy', current_setting('diskari.original')::jsonb,
    'replay', current_setting('diskari.replay')::jsonb), 'The attachment stores only the canonical attribution, baseline and verified inputs');
select is((pg_temp.publish_comparison(null)).follow_up -> 'replay', null::jsonb, 'The author can share the changes without any replay inputs');

select set_config('request.jwt.claim.sub', 'a2700000-0000-4000-8000-000000000001', true);
select throws_ok($$ select pg_temp.publish_comparison(current_setting('diskari.replay')::jsonb) $$,
  '22023', null, 'A reader cannot publish another account’s tested revision');
select is((public.feed_posts_by_ids(array[current_setting('diskari.comparison_post')::uuid]) -> 'posts' -> 0 ->> 'source_available')::boolean,
  true, 'A reader can navigate to an available source');
insert into public.feed_comments (post_id, author_name, body)
values (current_setting('diskari.comparison_post')::uuid, 'source author', 'Thanks for the follow-up.');
delete from public.feed_posts where id = 'f2700000-0000-4000-8000-000000000001';
select set_config('diskari.read_post',
  (public.feed_posts_by_ids(array[current_setting('diskari.comparison_post')::uuid]) -> 'posts' -> 0)::text, true);
select is((current_setting('diskari.read_post')::jsonb ->> 'source_available')::boolean, false, 'A removed source loses its link');
select is(current_setting('diskari.read_post')::jsonb -> 'follow_up' ->> 'sourceCreator', 'source author',
  'Deleting the source keeps credit on the follow-up');
select is((current_setting('diskari.read_post')::jsonb ->> 'reply_count')::int, 1, 'The follow-up discussion survives source deletion');

select set_config('request.jwt.claim.sub', 'a2700000-0000-4000-8000-000000000002', true);
select is((select jsonb_build_array(suggestion.bot_id, suggestion.revision_number, suggestion.author_name, suggestion.body)
  from public.feed_comments as reply
  cross join lateral public.feed_suggestion(reply.post_id, reply.id) as suggestion
  where reply.post_id = current_setting('diskari.comparison_post')::uuid),
  '["comparison-bot", 2, "source author", "Thanks for the follow-up."]'::jsonb,
  'The author can try a reply on the tested revision post');

reset role;
select * from finish();
rollback;
