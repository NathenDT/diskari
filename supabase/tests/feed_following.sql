begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(24);

insert into auth.users (id) values
  ('a3000000-0000-4000-8000-000000000001'),
  ('a3000000-0000-4000-8000-000000000002'),
  ('a3000000-0000-4000-8000-000000000003');
insert into diskari_private.account_plans (user_id, role)
select id, 'admin' from auth.users where id::text like 'a3000000-0000-4000-8000-%';

select set_config('diskari.base', '{
  "schemaVersion": 1, "name": "Published rules", "description": "", "side": "yes",
  "contracts": 5, "maxEntryCostCents": 510, "cooldownMinutes": 0,
  "entry": {"match": "all", "conditions": [{"signal": "midpoint", "operator": "gte", "value": 5}]},
  "exit": null, "agent": null
}', true);
select set_config('diskari.changed', jsonb_set(current_setting('diskari.base')::jsonb, '{contracts}', '7')::text, true);

create function pg_temp.use_account(account integer)
returns text language sql as $$
  select set_config('request.jwt.claim.sub', 'a3000000-0000-4000-8000-00000000000' || account, true)
$$;

create function pg_temp.save_test_bot(bot_id text, expected integer, strategy jsonb, source_id text default null)
returns integer language sql as $$
  select public.save_bot(expected, jsonb_build_object(
    'id', bot_id, 'draft', '{}'::jsonb, 'suggestedMarketId', 'rate-decision',
    'revisions', case when expected = 0 then jsonb_build_array(
      jsonb_build_object('number', 1, 'savedAt', 0, 'strategy', strategy)
    ) else jsonb_build_array(
      jsonb_build_object('number', 1, 'savedAt', 0, 'strategy', current_setting('diskari.base')::jsonb),
      jsonb_build_object('number', 2, 'savedAt', 1, 'strategy', strategy)
    ) end
  ) || case when source_id is null then '{}'::jsonb else jsonb_build_object(
    'source', jsonb_build_object('exampleId', source_id, 'creator', 'original author', 'name', 'Published rules')
  ) end)
$$;

set local role authenticated;
select pg_temp.use_account(1);
select pg_temp.save_test_bot('published', 0, current_setting('diskari.base')::jsonb);
select set_config('diskari.first_post', (public.publish_feed_bot('original author', 'First revision', 'published', 1)).id::text, true);
select set_config('diskari.lineage', (select lineage_id::text from public.feed_posts
  where id = current_setting('diskari.first_post')::uuid), true);
select ok(current_setting('diskari.lineage') is not null, 'Publishing a saved bot assigns a lineage');
select public.set_feed_public_preview(current_setting('diskari.first_post')::uuid, true);

select pg_temp.use_account(2);
select is(jsonb_array_length(public.feed_following_page() -> 'posts'), 0, 'Following starts empty for a new account');
insert into public.feed_follows (user_id, lineage_id) values (auth.uid(), current_setting('diskari.lineage')::uuid);
insert into public.feed_follows (user_id, lineage_id) values (auth.uid(), current_setting('diskari.lineage')::uuid) on conflict do nothing;
select is((select count(*) from public.feed_follows), 1::bigint, 'Following the same lineage is idempotent');
select is(public.feed_following_page() -> 'posts' -> 0 ->> 'id', current_setting('diskari.first_post'), 'Following shows its published posts');
select is(public.feed_following_page() -> 'posts' -> 0 ->> 'viewer_following', 'true', 'Following state is hydrated for the viewer');
select is(public.feed_following_page() -> 'posts' -> 0 ->> 'public_preview', 'true', 'Following retains public preview state');

insert into public.feed_posts (author_name, repost_of) values ('reader', current_setting('diskari.first_post')::uuid);
select is(jsonb_array_length(public.feed_following_page() -> 'posts'), 1, 'A repost does not create a Following entry');
select is((select post ->> 'lineage_id' from jsonb_array_elements(public.feed_latest_page() -> 'posts') as post
  where post ->> 'repost_of' = current_setting('diskari.first_post')), current_setting('diskari.lineage'), 'The repost shares its original lineage');
select throws_ok($$ insert into public.feed_follows (user_id, lineage_id) values
  ('a3000000-0000-4000-8000-000000000001', current_setting('diskari.lineage')::uuid) $$,
  '42501', null, 'A reader cannot change another account’s follows');
select throws_ok($$ insert into public.feed_follows (user_id, lineage_id) values (auth.uid(), gen_random_uuid()) $$,
  '42501', null, 'A reader cannot follow an unpublished lineage');

select pg_temp.use_account(1);
select is((select count(*) from public.feed_follows), 0::bigint, 'The author cannot see the reader’s follows');
select pg_temp.save_test_bot('published', 1, current_setting('diskari.changed')::jsonb);
select set_config('diskari.second_post', (public.publish_feed_bot('original author', 'Later revision', 'published', 2)).id::text, true);
select is((select lineage_id::text from public.feed_posts where id = current_setting('diskari.second_post')::uuid),
  current_setting('diskari.lineage'), 'A revised strategy keeps the same lineage');
select pg_temp.save_test_bot('independent', 0, current_setting('diskari.changed')::jsonb);
select isnt((public.publish_feed_bot('original author', 'Different bot', 'independent', 1)).lineage_id::text,
  current_setting('diskari.lineage'), 'A different bot with identical rules has its own lineage');

select pg_temp.use_account(3);
select pg_temp.save_test_bot('copy', 0, current_setting('diskari.base')::jsonb, current_setting('diskari.first_post'));
select pg_temp.save_test_bot('copy', 1, current_setting('diskari.changed')::jsonb, current_setting('diskari.first_post'));
select pg_temp.use_account(1);
delete from public.feed_posts where id = current_setting('diskari.first_post')::uuid;
select pg_temp.use_account(3);
select set_config('diskari.comparison_post', (public.publish_feed_comparison(
  'copy author', '', 'copy', 2, current_setting('diskari.first_post'),
  current_setting('diskari.changed')::jsonb, current_setting('diskari.base')::jsonb)).id::text, true);
select is((select lineage_id::text from public.feed_posts where id = current_setting('diskari.comparison_post')::uuid),
  current_setting('diskari.lineage'), 'A comparison published from a saved copy inherits the removed source lineage');

select pg_temp.use_account(2);
select is(jsonb_array_length(public.feed_following_page() -> 'posts'), 2, 'Following keeps the new revision and comparison after source deletion');
select ok(exists (select 1 from jsonb_array_elements(public.feed_following_page() -> 'posts') as post
  where post ->> 'id' = current_setting('diskari.comparison_post') and post -> 'follow_up' is not null),
  'Followers get the canonical comparison attachment');

reset role;
update diskari_private.account_plans set role = 'member', trial_ends_at = null
  where user_id = 'a3000000-0000-4000-8000-000000000002';
set local role authenticated;
select is(jsonb_array_length(public.feed_following_page() -> 'posts'), 0, 'An existing follow does not bypass Feed access');
reset role;
update diskari_private.account_plans set role = 'admin' where user_id = 'a3000000-0000-4000-8000-000000000002';
insert into public.feed_posts (user_id, author_name, body, market_id, strategy, lineage_id, created_at)
select 'a3000000-0000-4000-8000-000000000001', 'original author', 'Update ' || index, 'rate-decision',
  current_setting('diskari.base')::jsonb, current_setting('diskari.lineage')::uuid, statement_timestamp()
from generate_series(1, 21) as index;

set local role authenticated;
select set_config('diskari.page', public.feed_following_page()::text, true);
select is(jsonb_array_length(current_setting('diskari.page')::jsonb -> 'posts'), 20, 'Following uses the Feed page size');
select is(current_setting('diskari.page')::jsonb ->> 'has_more', 'true', 'Following reports when more entries are available');
select is(jsonb_array_length(public.feed_following_page(
  (current_setting('diskari.page')::jsonb -> 'cursor' ->> 'created_at')::timestamptz,
  (current_setting('diskari.page')::jsonb -> 'cursor' ->> 'id')::uuid
) -> 'posts'), 3, 'Keyset pagination preserves three remaining entries across equal timestamps');
select throws_ok($$ select public.feed_following_page(now()) $$, '22023', null, 'A cursor requires both a time and a post ID');

delete from public.feed_follows where lineage_id = current_setting('diskari.lineage')::uuid;
select is(jsonb_array_length(public.feed_following_page() -> 'posts'), 0, 'Unfollowing immediately removes the lineage from the view');
select is((public.feed_posts_by_ids(array[current_setting('diskari.second_post')::uuid]) -> 'posts' -> 0 ->> 'viewer_following'),
  'false', 'Unfollowing keeps the underlying visible post available');
set local role anon;
select throws_ok($$ select public.feed_following_page() $$, '42501', null, 'Anonymous readers cannot use Following');
reset role;
select * from finish();
rollback;
