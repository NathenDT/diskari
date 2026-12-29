create table diskari_private.feed_post_bots (
  post_id uuid primary key references public.feed_posts(id) on delete cascade,
  user_id uuid not null,
  bot_id text not null,
  foreign key (user_id, bot_id) references public.bots(user_id, id) on delete cascade
);

create index feed_post_bots_bot_idx on diskari_private.feed_post_bots (user_id, bot_id);

alter function public.publish_feed_bot(text, text, text, integer, uuid, integer) set schema diskari_private;
alter function public.publish_feed_comparison(text, text, text, integer, text, jsonb, jsonb, jsonb, uuid, integer)
  set schema diskari_private;
revoke all on function diskari_private.publish_feed_bot(text, text, text, integer, uuid, integer),
  diskari_private.publish_feed_comparison(text, text, text, integer, text, jsonb, jsonb, jsonb, uuid, integer)
  from public, anon, authenticated;

create function public.publish_feed_bot(
  p_author_name text, p_body text, p_bot_id text, p_revision_number integer,
  p_run_id uuid default null, p_through_sequence integer default null
)
returns public.feed_posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  post public.feed_posts;
begin
  post := diskari_private.publish_feed_bot(p_author_name, p_body, p_bot_id, p_revision_number, p_run_id, p_through_sequence);
  insert into diskari_private.feed_post_bots (post_id, user_id, bot_id) values (post.id, post.user_id, p_bot_id);
  return post;
end;
$$;

create function public.publish_feed_comparison(
  p_author_name text, p_body text, p_bot_id text, p_revision_number integer,
  p_source_id text, p_tested_strategy jsonb, p_original_strategy jsonb,
  p_replay jsonb default null, p_run_id uuid default null, p_through_sequence integer default null
)
returns public.feed_posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  post public.feed_posts;
begin
  post := diskari_private.publish_feed_comparison(p_author_name, p_body, p_bot_id, p_revision_number,
    p_source_id, p_tested_strategy, p_original_strategy, p_replay, p_run_id, p_through_sequence);
  insert into diskari_private.feed_post_bots (post_id, user_id, bot_id) values (post.id, post.user_id, p_bot_id);
  return post;
end;
$$;

create function public.feed_suggestion(p_post_id uuid, p_reply_id uuid default null)
returns table (bot_id text, revision_number integer, author_name text, body text)
language sql
stable
security definer
set search_path = ''
as $$
  select link.bot_id, post.revision_number, reply.author_name, reply.body
  from diskari_private.feed_post_bots as link
  join public.feed_posts as post on post.id = link.post_id and post.user_id = link.user_id
  left join public.feed_comments as reply on reply.post_id = post.id and reply.id = p_reply_id
  where post.id = p_post_id and post.repost_of is null
    and link.user_id = (select auth.uid()) and (select public.has_workspace_access());
$$;

revoke all on function public.publish_feed_bot(text, text, text, integer, uuid, integer),
  public.publish_feed_comparison(text, text, text, integer, text, jsonb, jsonb, jsonb, uuid, integer), public.feed_suggestion(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.publish_feed_bot(text, text, text, integer, uuid, integer),
  public.publish_feed_comparison(text, text, text, integer, text, jsonb, jsonb, jsonb, uuid, integer), public.feed_suggestion(uuid, uuid)
  to authenticated;
