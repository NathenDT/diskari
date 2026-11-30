"use client";

import { ArrowLeft, GitFork, Heart, MessageSquare, Repeat2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import {
  authorNameFromEmail, centUnits, conditionLabel, exampleFromPost, examples, feedBodyMax, feedCommentBodyMax, feedSourceId,
  formatFeedTime, formatMoney, type CommunityExample, type StrategySpec,
} from "@diskari/core";
import { savedBotSnapshots, useFeed, type Bot, type FeedEntry } from "@diskari/workspace";
import { createClient } from "../utils/supabase/client";

export function Discover({ onFork, ready, bots, accountId, email }: {
  onFork: (example: CommunityExample, comment?: CommunityExample["comments"][number]) => void;
  ready: boolean;
  bots: Bot[];
  accountId: string;
  email: string;
}) {
  const client = useMemo(() => createClient(), []);
  const feed = useFeed(client, accountId);
  const saved = useMemo(() => savedBotSnapshots(bots), [bots]);
  const [body, setBody] = useState("");
  const [botId, setBotId] = useState("");
  const [open, setOpen] = useState<{ kind: "post" | "sample"; id: string } | null>(null);
  const author = authorNameFromEmail(email);
  const selected = saved.find((bot) => bot.id === botId) ?? saved[0];
  const openedPost = open?.kind === "post" ? feed.posts.find((post) => post.id === open.id) : undefined;
  const openedSample = open?.kind === "sample" ? examples.find((example) => example.id === open.id) : undefined;

  useEffect(() => {
    if (!saved.some((bot) => bot.id === botId)) setBotId(saved[0]?.id ?? "");
  }, [saved, botId]);

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!ready || !selected || !body.trim() || feed.posting) return;
    const posted = await feed.publish({
      authorName: author,
      body,
      marketId: selected.marketId,
      strategy: selected.strategy,
    });
    if (posted) setBody("");
  }

  if (openedPost) return <div className="feed">
    <PostDetail post={openedPost} accountId={accountId} authorName={author} ready={ready}
      onBack={() => setOpen(null)} onFork={() => onFork(exampleFromPost(openedPost))}
      onDelete={() => { void feed.remove(openedPost.id); setOpen(null); }}
      onLike={() => void feed.like(feedSourceId(openedPost))} onRepost={() => void feed.repost(openedPost, author)}
      onComment={(text) => feed.comment(feedSourceId(openedPost), author, text)}
      onDeleteComment={(commentId) => void feed.removeComment(feedSourceId(openedPost), commentId)} />
  </div>;

  if (openedSample) return <div className="feed">
    <SampleDetail example={openedSample} ready={ready} onBack={() => setOpen(null)} onFork={onFork} />
  </div>;

  return <div className="feed">
    <form className="feed-composer" onSubmit={publish}>
      <div className="feed-composer-row">
        <Avatar name={author} />
        <label className="feed-caption">
          <span className="sr-only">What do you want to say?</span>
          <textarea value={body} maxLength={feedBodyMax} placeholder="Say what you want"
            onChange={(event) => setBody(event.target.value)} />
        </label>
      </div>
      <div className="feed-composer-actions">
        {saved.length > 0 ? <label className="feed-bot-picker">
          <span>Bot to show</span>
          <select value={selected?.id ?? ""} onChange={(event) => setBotId(event.target.value)} disabled={!ready}>
            {saved.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
          </select>
        </label> : <p>Save a bot on My Bots before you can show one here.</p>}
        <button className="primary-button" type="submit" disabled={!ready || !selected || !body.trim() || feed.posting}>
          {feed.posting ? "Posting…" : "Post"}
        </button>
      </div>
      {feed.error && <p className="notice error" role="alert">{feed.error}</p>}
      {feed.status === "error" && <button className="secondary-button" type="button" onClick={() => void feed.reload()}>Retry</button>}
    </form>

    {feed.status === "loading" && <p className="feed-status" role="status">Loading the feed…</p>}
    <div className="feed-list">
      {feed.posts.map((post) => <FeedItem key={post.id} post={post} accountId={accountId} ready={ready}
        onOpen={() => setOpen({ kind: "post", id: post.id })}
        onFork={() => onFork(exampleFromPost(post))} onDelete={() => void feed.remove(post.id)}
        onLike={() => void feed.like(feedSourceId(post))} onRepost={() => void feed.repost(post, author)} />)}
    </div>

    <h2 className="feed-section">Sample strategies</h2>
    <div className="feed-list">
      {examples.map((example) => <SampleItem key={example.id} example={example} ready={ready}
        onOpen={() => setOpen({ kind: "sample", id: example.id })} onFork={() => onFork(example)} />)}
    </div>
  </div>;
}

function Avatar({ name }: { name: string }) {
  return <span className="feed-avatar" aria-hidden="true">{(name.trim().slice(0, 1) || "?").toUpperCase()}</span>;
}

function stopRowClick(event: MouseEvent) {
  event.stopPropagation();
}

function FeedItem({ post, accountId, ready, onOpen, onFork, onDelete, onLike, onRepost }: {
  post: FeedEntry;
  accountId: string;
  ready: boolean;
  onOpen: () => void;
  onFork: () => void;
  onDelete: () => void;
  onLike: () => void;
  onRepost: () => void;
}) {
  const author = post.originalAuthorName ?? post.authorName;
  return <article className="feed-post" onClick={onOpen}>
    <Avatar name={post.repostOf ? post.authorName : author} />
    <div>
      {post.repostOf && <p className="feed-repost-label"><Repeat2 size={14} /> {post.authorName} reposted</p>}
      <header className="feed-meta">
        <strong>{author}</strong>
        <span>@{author}</span>
        <time dateTime={post.createdAt}>· {formatFeedTime(post.createdAt)}</time>
        {post.userId === accountId && <button className="text-button feed-delete" type="button" onClick={(event) => { stopRowClick(event); onDelete(); }}>{post.repostOf ? "Undo" : "Delete"}</button>}
      </header>
      <p className="feed-body">{post.body}</p>
      <BotCard strategy={post.strategy} ready={ready} onFork={onFork} />
      <Actions commentCount={post.comments.length} likeCount={post.likeCount} liked={post.liked}
        repostCount={post.repostCount} reposted={post.reposted} onComment={onOpen} onLike={onLike} onRepost={onRepost} />
    </div>
  </article>;
}

function SampleItem({ example, ready, onOpen, onFork }: {
  example: CommunityExample;
  ready: boolean;
  onOpen: () => void;
  onFork: () => void;
}) {
  return <article className="feed-post" onClick={onOpen}>
    <Avatar name={example.creator} />
    <div>
      <header className="feed-meta">
        <strong>{example.creator}</strong>
        <span>@{example.creator}</span>
        <span>· {example.category}</span>
      </header>
      <p className="feed-body">{example.strategy.description}</p>
      <BotCard strategy={example.strategy} ready={ready} onFork={onFork} hideDescription />
      <Actions commentCount={example.comments.length} onComment={onOpen} />
    </div>
  </article>;
}

function PostDetail({ post, accountId, authorName, ready, onBack, onFork, onDelete, onLike, onRepost, onComment, onDeleteComment }: {
  post: FeedEntry;
  accountId: string;
  authorName: string;
  ready: boolean;
  onBack: () => void;
  onFork: () => void;
  onDelete: () => void;
  onLike: () => void;
  onRepost: () => void;
  onComment: (body: string) => Promise<boolean>;
  onDeleteComment: (commentId: string) => void;
}) {
  const reply = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const author = post.originalAuthorName ?? post.authorName;

  async function sendComment(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || sending) return;
    setSending(true);
    const saved = await onComment(draft);
    setSending(false);
    if (saved) setDraft("");
  }

  return <div className="feed-detail">
    <button className="feed-back" type="button" onClick={onBack}><ArrowLeft size={18} /> Post</button>
    <article className="feed-post feed-post-open">
      <Avatar name={author} />
      <div>
        {post.repostOf && <p className="feed-repost-label"><Repeat2 size={14} /> {post.authorName} reposted</p>}
        <header className="feed-meta">
          <strong>{author}</strong>
          {post.userId === accountId && <button className="text-button feed-delete" type="button" onClick={onDelete}>{post.repostOf ? "Undo" : "Delete"}</button>}
        </header>
        <span className="feed-handle">@{author}</span>
      </div>
    </article>
    <p className="feed-detail-body">{post.body}</p>
    <BotCard strategy={post.strategy} ready={ready} onFork={onFork} />
    <p className="feed-detail-time"><time dateTime={post.createdAt}>{formatFeedTime(post.createdAt)}</time></p>
    <Actions commentCount={post.comments.length} likeCount={post.likeCount} liked={post.liked}
      repostCount={post.repostCount} reposted={post.reposted} onComment={() => reply.current?.focus()} onLike={onLike} onRepost={onRepost} />
    <form className="feed-reply" onSubmit={sendComment}>
      <Avatar name={authorName} />
      <label>
        <span className="sr-only">Post your comment</span>
        <input ref={reply} value={draft} maxLength={feedCommentBodyMax} placeholder="Post your comment" onChange={(event) => setDraft(event.target.value)} />
      </label>
      <button className="primary-button" type="submit" disabled={!draft.trim() || sending}>{sending ? "Sending…" : "Reply"}</button>
    </form>
    <div className="feed-thread">
      {post.comments.length === 0 && <p className="feed-empty">No comments yet.</p>}
      {post.comments.map((comment) => <article className="feed-comment" key={comment.id}>
        <Avatar name={comment.authorName} />
        <div>
          <header className="feed-meta">
            <strong>{comment.authorName}</strong>
            <span>@{comment.authorName}</span>
            <time dateTime={comment.createdAt}>· {formatFeedTime(comment.createdAt)}</time>
            {comment.userId === accountId && <button className="text-button feed-delete" type="button" onClick={() => onDeleteComment(comment.id)}>Delete</button>}
          </header>
          <p>{comment.body}</p>
        </div>
      </article>)}
    </div>
  </div>;
}

function SampleDetail({ example, ready, onBack, onFork }: {
  example: CommunityExample;
  ready: boolean;
  onBack: () => void;
  onFork: (example: CommunityExample, comment?: CommunityExample["comments"][number]) => void;
}) {
  return <div className="feed-detail">
    <button className="feed-back" type="button" onClick={onBack}><ArrowLeft size={18} /> Post</button>
    <article className="feed-post feed-post-open">
      <Avatar name={example.creator} />
      <div>
        <header className="feed-meta"><strong>{example.creator}</strong></header>
        <span className="feed-handle">@{example.creator}</span>
      </div>
    </article>
    <p className="feed-detail-body">{example.strategy.description}</p>
    <BotCard strategy={example.strategy} ready={ready} onFork={() => onFork(example)} hideDescription />
    <p className="feed-detail-time">{example.category}</p>
    <div className="feed-thread">
      <h2 className="feed-thread-title">Comments</h2>
      {example.comments.map((comment) => <article className="feed-comment" key={comment.id}>
        <Avatar name={comment.author} />
        <div>
          <header className="feed-meta"><strong>{comment.author}</strong><span>@{comment.author}</span></header>
          <p>{comment.text}</p>
          <button className="text-button" type="button" disabled={!ready} onClick={() => onFork(example, comment)}>Use this comment</button>
        </div>
      </article>)}
    </div>
  </div>;
}

function Actions({ commentCount, likeCount = 0, liked = false, repostCount = 0, reposted = false, onComment, onLike, onRepost }: {
  commentCount: number;
  likeCount?: number;
  liked?: boolean;
  repostCount?: number;
  reposted?: boolean;
  onComment: () => void;
  onLike?: () => void;
  onRepost?: () => void;
}) {
  return <div className="feed-actions" onClick={stopRowClick}>
    <button className="feed-action comment" type="button" aria-label={countLabel("Comment", commentCount)} onClick={onComment}>
      <MessageSquare size={18} />{commentCount > 0 && <span>{commentCount}</span>}
    </button>
    {onRepost && <button className="feed-action repost" type="button" aria-pressed={reposted} aria-label={countLabel("Repost", repostCount)} onClick={onRepost}>
      <Repeat2 size={18} />{repostCount > 0 && <span>{repostCount}</span>}
    </button>}
    {onLike && <button className="feed-action like" type="button" aria-pressed={liked} aria-label={countLabel("Like", likeCount)} onClick={onLike}>
      <Heart size={18} fill={liked ? "currentColor" : "none"} />{likeCount > 0 && <span>{likeCount}</span>}
    </button>}
  </div>;
}

function countLabel(name: string, count: number) {
  return count > 0 ? `${name}, ${count}` : name;
}

function BotCard({ strategy, ready, onFork, hideDescription = false }: {
  strategy: StrategySpec;
  ready: boolean;
  onFork: () => void;
  hideDescription?: boolean;
}) {
  return <div className="feed-bot" onClick={stopRowClick}>
    <div className="feed-bot-title">
      <strong>{strategy.name}</strong>
      <span className={`side-tag ${strategy.side}`}><span />{strategy.side.toUpperCase()}</span>
    </div>
    {!hideDescription && strategy.description && <p>{strategy.description}</p>}
    <ul>{strategy.entry.conditions.map((condition, index) => <li key={index}>{conditionLabel(condition)}</li>)}</ul>
    <p className="feed-bot-meta">{strategy.contracts} contracts per entry · {formatMoney(strategy.maxEntryCostCents * centUnits)} cost cap</p>
    <button className="secondary-button" type="button" disabled={!ready} onClick={onFork}><GitFork size={16} /> Use this bot</button>
  </div>;
}
