begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(49);

insert into auth.users (id)
select ('a1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
from generate_series(1, 12) as n;
insert into diskari_private.account_plans (user_id, role)
select id, 'admin' from auth.users where id::text like 'a1000000-0000-4000-8000-%';

create temporary table test_strategy as select '{
  "schemaVersion":1,"name":"Buy YES","description":"","side":"yes","contracts":5,"maxEntryCostCents":510,"cooldownMinutes":0,
  "entry":{"match":"all","conditions":[{"signal":"midpoint","operator":"gte","value":5}]},"exit":null
}'::jsonb as spec;

insert into public.feed_posts (id, user_id, author_name, body, market_id, strategy, created_at)
select
  ('f1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'a1000000-0000-4000-8000-000000000001',
  'owner',
  'Post ' || n,
  'market',
  spec,
  now() - interval '30 days'
from generate_series(1, 21) as n
cross join test_strategy;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000001', true);
select set_config('diskari.latest_page', public.feed_latest_page(null, null)::text, true);

select is(jsonb_array_length(current_setting('diskari.latest_page')::jsonb -> 'posts'), 20, 'Latest returns the first 20 posts');
select is((current_setting('diskari.latest_page')::jsonb ->> 'has_more')::boolean, true, 'Latest reports another page after a full page');
select is(
  current_setting('diskari.latest_page')::jsonb -> 'posts' -> 0 ->> 'id',
  'f1000000-0000-4000-8000-000000000021',
  'Equal timestamps stay ordered by post id'
);
select is(
  current_setting('diskari.latest_page')::jsonb -> 'posts' -> 1 ->> 'id',
  'f1000000-0000-4000-8000-000000000020',
  'The next equal timestamp follows the lower post id'
);
select is(
  current_setting('diskari.latest_page')::jsonb -> 'cursor' ->> 'id',
  'f1000000-0000-4000-8000-000000000002',
  'The latest cursor is the last row on the page'
);
select ok(current_setting('diskari.latest_page')::jsonb -> 'posts' -> 0 ->> 'repost_of' is null, 'Latest includes original posts');

select set_config('diskari.latest_next', public.feed_latest_page(
  (current_setting('diskari.latest_page')::jsonb -> 'cursor' ->> 'created_at')::timestamptz,
  (current_setting('diskari.latest_page')::jsonb -> 'cursor' ->> 'id')::uuid
)::text, true);
select is(jsonb_array_length(current_setting('diskari.latest_next')::jsonb -> 'posts'), 1, 'The next latest page starts after the cursor');
select is(
  current_setting('diskari.latest_next')::jsonb -> 'posts' -> 0 ->> 'id',
  'f1000000-0000-4000-8000-000000000001',
  'The last original is not repeated on the first page'
);
select is((current_setting('diskari.latest_next')::jsonb ->> 'has_more')::boolean, false, 'The last latest page reports no further rows');

reset role;
insert into public.feed_posts (id, user_id, author_name, body, market_id, strategy, created_at, repost_of, original_author_name)
select
  'f1000000-0000-4000-8000-000000000099',
  'a1000000-0000-4000-8000-000000000001',
  'owner',
  'Fresh repost',
  'market',
  spec,
  now(),
  'f1000000-0000-4000-8000-000000000001',
  'owner'
from test_strategy;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000001', true);
select is(
  public.feed_latest_page(null, null) -> 'posts' -> 0 ->> 'id',
  'f1000000-0000-4000-8000-000000000099',
  'A new repost appears at the start of a fresh latest page'
);
select is(
  public.feed_latest_page(null, null) -> 'posts' -> 0 ->> 'repost_of',
  'f1000000-0000-4000-8000-000000000001',
  'Latest includes reposts'
);
select is(
  public.feed_latest_page(
    (current_setting('diskari.latest_page')::jsonb -> 'cursor' ->> 'created_at')::timestamptz,
    (current_setting('diskari.latest_page')::jsonb -> 'cursor' ->> 'id')::uuid
  ) -> 'posts' -> 0 ->> 'id',
  'f1000000-0000-4000-8000-000000000001',
  'A new post stays off an already-open cursor'
);

reset role;
delete from public.feed_posts where id = 'f1000000-0000-4000-8000-000000000099';

insert into public.feed_comments (id, post_id, user_id, author_name, body, created_at)
select
  ('f2000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'f1000000-0000-4000-8000-000000000001',
  'a1000000-0000-4000-8000-000000000001',
  'owner',
  'Reply ' || n,
  case
    when n >= 20 then now() - interval '30 days' + interval '1 minute'
    else now() - interval '30 days' + n * interval '1 second'
  end
from generate_series(1, 21) as n;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000001', true);
select set_config('diskari.reply_page', public.feed_reply_page('f1000000-0000-4000-8000-000000000001', null, null)::text, true);
select is(jsonb_array_length(current_setting('diskari.reply_page')::jsonb -> 'replies'), 20, 'A thread opens on the newest 20 replies');
select is((current_setting('diskari.reply_page')::jsonb ->> 'has_more')::boolean, true, 'Reply pages report older replies');
select is(
  current_setting('diskari.reply_page')::jsonb -> 'replies' -> 0 ->> 'id',
  'f2000000-0000-4000-8000-000000000002',
  'The newest replies are returned in chronological order'
);
select is(
  current_setting('diskari.reply_page')::jsonb -> 'replies' -> 18 ->> 'id',
  'f2000000-0000-4000-8000-000000000020',
  'Equal reply timestamps keep the lower id first'
);
select is(
  current_setting('diskari.reply_page')::jsonb -> 'replies' -> 19 ->> 'id',
  'f2000000-0000-4000-8000-000000000021',
  'The higher reply id follows when timestamps match'
);
select is(
  public.feed_reply_page(
    'f1000000-0000-4000-8000-000000000001',
    (current_setting('diskari.reply_page')::jsonb -> 'replies' -> 0 ->> 'created_at')::timestamptz,
    (current_setting('diskari.reply_page')::jsonb -> 'replies' -> 0 ->> 'id')::uuid
  ) -> 'replies' -> 0 ->> 'id',
  'f2000000-0000-4000-8000-000000000001',
  'Load older replies continues before the oldest loaded reply'
);
select is((public.feed_reply_page(
  'f1000000-0000-4000-8000-000000000001',
  (current_setting('diskari.reply_page')::jsonb -> 'replies' -> 0 ->> 'created_at')::timestamptz,
  (current_setting('diskari.reply_page')::jsonb -> 'replies' -> 0 ->> 'id')::uuid
) ->> 'has_more')::boolean, false, 'The oldest reply page reports no further replies');

select set_config('diskari.detail_post', public.feed_posts_by_ids(array['f1000000-0000-4000-8000-000000000001']::uuid[])::text, true);
select is((current_setting('diskari.detail_post')::jsonb -> 'posts' -> 0 ->> 'reply_count')::int, 21, 'Post details include the reply count');
select ok(not (current_setting('diskari.detail_post')::jsonb -> 'posts' -> 0 ? 'replies'), 'Post details omit reply bodies');
select throws_ok(
  $$ select public.feed_latest_page('2026-01-01T00:00:00Z', null) $$,
  '22023', null, 'A latest cursor needs both a time and a post'
);
select throws_ok(
  $$ select public.feed_reply_page('f1000000-0000-4000-8000-000000000001', null, 'f2000000-0000-4000-8000-000000000001') $$,
  '22023', null, 'A reply cursor needs both a time and a reply'
);

select is(
  public.feed_posts_by_ids(array[
    'f1000000-0000-4000-8000-000000000015'::uuid,
    'f1000000-0000-4000-8000-000000000098'::uuid,
    'f1000000-0000-4000-8000-000000000014'::uuid
  ]) -> 'posts' -> 0 ->> 'id',
  'f1000000-0000-4000-8000-000000000015',
  'Batched posts keep the requested order'
);
select is(
  public.feed_posts_by_ids(array[
    'f1000000-0000-4000-8000-000000000015'::uuid,
    'f1000000-0000-4000-8000-000000000098'::uuid,
    'f1000000-0000-4000-8000-000000000014'::uuid
  ]) -> 'posts' -> 1 ->> 'id',
  'f1000000-0000-4000-8000-000000000014',
  'Batched posts skip a deleted id'
);
select is(jsonb_array_length(public.feed_posts_by_ids((
  select array_agg(('f1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid order by n)
  from generate_series(1, 21) as n
)) -> 'posts'), 20, 'Batched post details stop at 20 ids');

reset role;
insert into public.feed_posts (id, user_id, author_name, body, market_id, strategy, created_at)
select id, 'a1000000-0000-4000-8000-000000000001', 'owner', 'Rank ' || id::text, 'market', spec, created_at
from test_strategy
cross join (values
  ('e2000000-0000-4000-8000-000000000001'::uuid, now() - interval '1 hour'),
  ('e2000000-0000-4000-8000-000000000002'::uuid, now() - interval '3 hours'),
  ('e2000000-0000-4000-8000-000000000003'::uuid, now() - interval '5 hours'),
  ('e2000000-0000-4000-8000-000000000004'::uuid, now() - interval '2 hours'),
  ('e2000000-0000-4000-8000-000000000005'::uuid, now() - interval '8 hours'),
  ('e2000000-0000-4000-8000-000000000006'::uuid, now() - interval '8 hours'),
  ('e2000000-0000-4000-8000-000000000007'::uuid, now() - interval '20 days')
) as ranked(id, created_at);

insert into public.feed_posts (id, user_id, author_name, body, market_id, strategy, created_at, repost_of, original_author_name)
select id, 'a1000000-0000-4000-8000-000000000001', 'owner', 'Rank repost', 'market', spec, now(), repost_of, 'owner'
from test_strategy
cross join (values
  ('e2000000-0000-4000-8000-000000000008'::uuid, 'e2000000-0000-4000-8000-000000000004'::uuid),
  ('e2000000-0000-4000-8000-000000000009'::uuid, 'e2000000-0000-4000-8000-000000000003'::uuid)
) as reposted(id, repost_of);

insert into public.feed_likes (post_id, user_id)
select 'e2000000-0000-4000-8000-000000000001', ('a1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
from generate_series(1, 12) as n
where n <> 2;

insert into public.feed_comments (post_id, user_id, author_name, body)
values
  ('e2000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'owner', 'One reply'),
  ('e2000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000002', 'other', 'Another reply');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000001', true);
select set_config('diskari.recommended', public.feed_recommendations()::text, true);
select is(
  (select jsonb_agg(item ->> 'id' order by ordinality)
   from jsonb_array_elements(current_setting('diskari.recommended')::jsonb -> 'posts') with ordinality as posts(item, ordinality)),
  jsonb_build_array(
    'e2000000-0000-4000-8000-000000000001',
    'e2000000-0000-4000-8000-000000000002',
    'e2000000-0000-4000-8000-000000000004',
    'e2000000-0000-4000-8000-000000000003',
    'e2000000-0000-4000-8000-000000000006',
    'e2000000-0000-4000-8000-000000000005'
  ),
  'Recent originals rank by engagement, then newer posts, then post id'
);
select is(current_setting('diskari.recommended')::jsonb -> 'ids', '[]'::jsonb, 'Remaining ids stay empty when the ranking fits on one page');
select is(
  (current_setting('diskari.recommended')::jsonb -> 'posts' -> 0 ->> 'like_count')::int,
  11,
  'Ranking uses the like count without changing the saved order'
);
select is(
  (current_setting('diskari.recommended')::jsonb -> 'posts' -> 3 ->> 'viewer_repost_id'),
  'e2000000-0000-4000-8000-000000000009',
  'Post details include the viewer repost id'
);

select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000002', true);
select set_config('diskari.recommended_other', public.feed_recommendations()::text, true);
select is(
  (select jsonb_agg(item ->> 'id' order by ordinality)
   from jsonb_array_elements(current_setting('diskari.recommended')::jsonb -> 'posts') with ordinality as posts(item, ordinality)),
  (select jsonb_agg(item ->> 'id' order by ordinality)
   from jsonb_array_elements(current_setting('diskari.recommended_other')::jsonb -> 'posts') with ordinality as posts(item, ordinality)),
  'Every account sees the same recommendation order'
);
select is(
  current_setting('diskari.recommended')::jsonb -> 'ids',
  current_setting('diskari.recommended_other')::jsonb -> 'ids',
  'Every account receives the same remaining recommendation ids'
);
select is((current_setting('diskari.recommended')::jsonb -> 'posts' -> 0 ->> 'liked')::boolean, true, 'The liker sees their own like');
select is((current_setting('diskari.recommended_other')::jsonb -> 'posts' -> 0 ->> 'liked')::boolean, false, 'Another account does not inherit that like');
select ok(
  current_setting('diskari.recommended_other')::jsonb -> 'posts' -> 3 ->> 'viewer_repost_id' is null,
  'Another account does not inherit the repost id'
);

reset role;
delete from public.feed_posts where id::text like 'e2000000-0000-4000-8000-%';

insert into public.feed_posts (id, user_id, author_name, body, market_id, strategy, created_at)
select
  ('d1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'a1000000-0000-4000-8000-000000000001',
  'owner',
  'Window ' || n,
  'market',
  spec,
  now() - (501 - n) * interval '1 minute'
from generate_series(1, 501) as n
cross join test_strategy;

insert into public.feed_likes (post_id, user_id)
select
  'd1000000-0000-4000-8000-000000000001',
  ('a1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
from generate_series(3, 12) as n;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000001', true);
select set_config('diskari.capped', public.feed_recommendations()::text, true);
select is(
  jsonb_array_length(current_setting('diskari.capped')::jsonb -> 'posts')
    + jsonb_array_length(current_setting('diskari.capped')::jsonb -> 'ids'),
  100,
  'Recommendations are capped at 100 posts'
);
select is(
  current_setting('diskari.capped')::jsonb -> 'posts' -> 0 ->> 'id',
  'd1000000-0000-4000-8000-000000000501',
  'The newest original in the ranking window leads when engagement is equal'
);
select ok(
  not exists (
    select 1 from jsonb_array_elements(current_setting('diskari.capped')::jsonb -> 'posts') as post
    where post ->> 'id' = 'd1000000-0000-4000-8000-000000000001'
  ) and not (current_setting('diskari.capped')::jsonb -> 'ids' ? 'd1000000-0000-4000-8000-000000000001'),
  'A popular original older than the 500 newest stays out of the ranking'
);

reset role;
delete from public.feed_posts where id::text like 'd1000000-0000-4000-8000-%';
insert into public.feed_posts (id, user_id, author_name, body, market_id, strategy, created_at, repost_of, original_author_name)
select
  'f1000000-0000-4000-8000-000000000090',
  'a1000000-0000-4000-8000-000000000002',
  'other',
  'Old repost',
  'market',
  spec,
  now() - interval '20 days',
  'f1000000-0000-4000-8000-000000000021',
  'owner'
from test_strategy;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000001', true);
select set_config('diskari.fallback', public.feed_recommendations()::text, true);
select is(
  current_setting('diskari.fallback')::jsonb -> 'posts' -> 0 ->> 'id',
  'f1000000-0000-4000-8000-000000000021',
  'An empty 14-day window falls back to the newest older originals'
);
select is(jsonb_array_length(current_setting('diskari.fallback')::jsonb -> 'posts'), 20, 'The fallback still returns the first 20 posts');
select is(
  current_setting('diskari.fallback')::jsonb -> 'ids' ->> 0,
  'f1000000-0000-4000-8000-000000000001',
  'Fallback ids keep the remaining originals in newest-first order'
);
select ok(
  not exists (
    select 1 from jsonb_array_elements(current_setting('diskari.fallback')::jsonb -> 'posts') as post
    where post ->> 'id' = 'f1000000-0000-4000-8000-000000000090'
  ) and not (current_setting('diskari.fallback')::jsonb -> 'ids' ? 'f1000000-0000-4000-8000-000000000090'),
  'Fallback recommendations stay limited to original posts'
);

reset role;
set local role anon;
select throws_ok($$ select public.feed_latest_page(null, null) $$, '42501', null, 'Anonymous clients cannot read latest pages');
select throws_ok($$ select public.feed_recommendations() $$, '42501', null, 'Anonymous clients cannot read recommendations');
select throws_ok($$ select public.feed_posts_by_ids(array['f1000000-0000-4000-8000-000000000001']::uuid[]) $$, '42501', null, 'Anonymous clients cannot read post details');
select throws_ok($$ select public.feed_reply_page('f1000000-0000-4000-8000-000000000001', null, null) $$, '42501', null, 'Anonymous clients cannot read replies');

set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select throws_ok($$ select public.feed_recommendations() $$, '42501', null, 'A signed-out session cannot read the feed');

select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000002', true);
with removed as (
  delete from public.feed_posts where id = 'f1000000-0000-4000-8000-000000000020' returning id
)
select is((select count(*)::int from removed), 0, 'Another account cannot delete a post');
select set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000001', true);
with removed as (
  delete from public.feed_posts where id = 'f1000000-0000-4000-8000-000000000021' returning id
)
select is((select count(*)::int from removed), 1, 'The owner can still delete their post');

select * from finish();
rollback;
