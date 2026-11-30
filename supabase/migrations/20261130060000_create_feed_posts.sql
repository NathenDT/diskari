create table public.feed_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  author_name text not null,
  body text not null,
  market_id text not null,
  strategy jsonb not null,
  created_at timestamptz not null default now(),
  constraint feed_post_author check (char_length(author_name) between 1 and 40),
  constraint feed_post_body check (char_length(body) between 1 and 500),
  constraint feed_post_market check (char_length(market_id) between 1 and 80),
  constraint feed_post_strategy check (
    (jsonb_typeof(strategy) = 'object' and strategy -> 'schemaVersion' = '1'::jsonb) is true
  )
);

comment on table public.feed_posts is 'Shared feed posts. Each row stores the author’s text and a copy of the saved strategy they chose to show.';

create index feed_posts_created_at_idx on public.feed_posts (created_at desc);

alter table public.feed_posts enable row level security;

revoke all on table public.feed_posts from public, anon, authenticated;
grant select, insert, delete on table public.feed_posts to authenticated;

create policy "Signed-in accounts can read feed posts"
  on public.feed_posts for select to authenticated
  using (true);

create policy "Accounts can post to the feed"
  on public.feed_posts for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Accounts can delete their feed posts"
  on public.feed_posts for delete to authenticated
  using ((select auth.uid()) = user_id);
