alter table public.feed_posts
  add column repost_of uuid references public.feed_posts(id) on delete cascade,
  add column original_author_name text;

alter table public.feed_posts
  add constraint feed_post_repost check (
    (repost_of is null and original_author_name is null)
    or (
      repost_of is not null
      and original_author_name is not null
      and char_length(original_author_name) between 1 and 40
    )
  );

create unique index feed_posts_one_repost_idx
  on public.feed_posts (user_id, repost_of)
  where repost_of is not null;

create index feed_posts_repost_of_idx
  on public.feed_posts (repost_of)
  where repost_of is not null;

create table public.feed_likes (
  post_id uuid not null references public.feed_posts(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.feed_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.feed_posts(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  author_name text not null,
  body text not null,
  created_at timestamptz not null default now(),
  constraint feed_comment_author check (char_length(author_name) between 1 and 40),
  constraint feed_comment_body check (char_length(body) between 1 and 300)
);

create index feed_comments_post_idx on public.feed_comments (post_id, created_at);

alter table public.feed_likes enable row level security;
alter table public.feed_comments enable row level security;

revoke all on table public.feed_likes from public, anon, authenticated;
revoke all on table public.feed_comments from public, anon, authenticated;
grant select, insert, delete on table public.feed_likes to authenticated;
grant select, insert, delete on table public.feed_comments to authenticated;

create policy "Signed-in accounts can read feed likes"
  on public.feed_likes for select to authenticated
  using (true);

create policy "Accounts can like a feed post"
  on public.feed_likes for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Accounts can remove their feed likes"
  on public.feed_likes for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Signed-in accounts can read feed comments"
  on public.feed_comments for select to authenticated
  using (true);

create policy "Accounts can comment on a feed post"
  on public.feed_comments for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Accounts can delete their feed comments"
  on public.feed_comments for delete to authenticated
  using ((select auth.uid()) = user_id);
