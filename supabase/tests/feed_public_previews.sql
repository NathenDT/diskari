begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

insert into auth.users (id) values ('a2900000-0000-4000-8000-000000000001'), ('a2900000-0000-4000-8000-000000000002');
insert into diskari_private.account_plans (user_id, role)
select id, 'admin' from auth.users where id::text like 'a2900000-0000-4000-8000-%';
select set_config('diskari.preview_strategy', '{
  "schemaVersion": 1, "name": "Published rules", "description": "", "side": "yes",
  "contracts": 2, "maxEntryCostCents": 40, "cooldownMinutes": 0,
  "entry": {"match": "all", "conditions": [{"signal": "midpoint", "operator": "gte", "value": 5}]},
  "exit": null
}', true);
insert into public.feed_posts (id, user_id, author_name, body, market_id, strategy, revision_number, paper_return)
values ('f2900000-0000-4000-8000-000000000001', 'a2900000-0000-4000-8000-000000000001', 'Author',
  'Approved caption', 'rate-decision', current_setting('diskari.preview_strategy')::jsonb, 1,
  '{"revisionNumber":1,"points":[["2025-03-19T18:00:00.000Z",0,1]]}');
insert into public.feed_comments (post_id, user_id, author_name, body)
values ('f2900000-0000-4000-8000-000000000001', 'a2900000-0000-4000-8000-000000000002', 'Reader', 'Signed-in comment');

set local role anon;
select is(read_feed_public_preview('f2900000-0000-4000-8000-000000000001'), null::jsonb, 'Existing posts are private by default');
select throws_ok($$ select * from public.feed_posts $$, '42501', null, 'Anonymous callers cannot read the Feed table');
select throws_ok($$ select public.set_feed_public_preview('f2900000-0000-4000-8000-000000000001', true) $$,
  '42501', null, 'Anonymous callers cannot turn on links');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a2900000-0000-4000-8000-000000000002', true);
select throws_ok($$ select public.set_feed_public_preview('f2900000-0000-4000-8000-000000000001', true) $$,
  '42501', null, 'A reader cannot opt in another author’s post');
with repost as (
  insert into public.feed_posts (user_id, author_name, repost_of)
  values ('a2900000-0000-4000-8000-000000000002', 'Reader', 'f2900000-0000-4000-8000-000000000001')
  returning id
)
select set_config('diskari.preview_repost', id::text, true) from repost;
select throws_ok($$ select public.set_feed_public_preview(current_setting('diskari.preview_repost')::uuid, true) $$,
  '42501', null, 'A reposter cannot create a new public link for another author’s snapshot');
select set_config('request.jwt.claim.sub', 'a2900000-0000-4000-8000-000000000001', true);
select lives_ok($$ select public.set_feed_public_preview('f2900000-0000-4000-8000-000000000001', true) $$, 'The author can opt in');
select is(feed_posts_by_ids(array['f2900000-0000-4000-8000-000000000001'::uuid]) -> 'posts' -> 0 -> 'public_preview',
  'true'::jsonb, 'The Feed reads the author’s current setting');
reset role;

set local role anon;
select set_config('diskari.preview',
  read_feed_public_preview('f2900000-0000-4000-8000-000000000001')::text, true);
select is((select array_agg(key order by key) from jsonb_object_keys(current_setting('diskari.preview')::jsonb) as key),
  array['authorName', 'body', 'followUp', 'id', 'kalshiTarget', 'marketId', 'paperReturn', 'revisionNumber', 'strategy'],
  'The public response has only approved snapshot fields');
select is(current_setting('diskari.preview')::jsonb ->> 'body', 'Approved caption', 'The preview includes the published caption');
select is(current_setting('diskari.preview')::jsonb -> 'strategy', current_setting('diskari.preview_strategy')::jsonb,
  'The preview uses the strategy on the publication');
select is(current_setting('diskari.preview')::jsonb -> 'paperReturn' -> 'revisionNumber',
  '1'::jsonb, 'The preview includes the explicitly shared paper return');
select is(read_feed_public_preview(current_setting('diskari.preview_repost')::uuid), null::jsonb, 'A repost ID is unavailable');
reset role;

set local role authenticated;
select public.set_feed_public_preview('f2900000-0000-4000-8000-000000000001', false);
reset role;
set local role anon;
select is(read_feed_public_preview('f2900000-0000-4000-8000-000000000001'), null::jsonb, 'Disabling the link revokes access');
reset role;
set local role authenticated;
select public.set_feed_public_preview('f2900000-0000-4000-8000-000000000001', true);
delete from public.feed_posts where id = 'f2900000-0000-4000-8000-000000000001';
reset role;
set local role anon;
select is(read_feed_public_preview('f2900000-0000-4000-8000-000000000001'), null::jsonb, 'Deleting the post revokes access');

reset role;
select * from finish();
rollback;
