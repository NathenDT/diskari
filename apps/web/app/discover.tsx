"use client";

import { ArrowLeft, ArrowUpRight, GitFork, Heart, MessageCircle, Repeat2, Send, SlidersHorizontal, Trash2 } from "lucide-react";
import { useMemo, useRef, useState, type FormEvent } from "react";
import {
  authorNameFromEmail, centUnits, conditionLabel, exampleFromPost, feedBodyMax, feedCommentBodyMax, feedSourceId,
  formatFeedTime, formatMoney, sideLabel, type CommunityExample, type FeedComment, type StrategySpec,
} from "@diskari/core";
import { savedBotSnapshots, useDemoDiscussion, useFeed, type Bot, type FeedEntry, type useBotHosting } from "@diskari/workspace";
import { PaperReturnMini } from "./chart";
import { createClient } from "../utils/supabase/client";

export function Discover({ onFork, ready, bots, accountId, email, shareBot, paperFor }: {
  onFork: (example: CommunityExample) => void;
  ready: boolean;
  bots: Bot[];
  accountId: string;
  email: string;
  shareBot?: string;
  paperFor?: ReturnType<typeof useBotHosting>["returns"];
}) {
  const client = useMemo(() => createClient(), []);
  const feed = useFeed(client, accountId);
  const saved = useMemo(() => savedBotSnapshots(bots), [bots]);
  const [body, setBody] = useState("");
  const [botId, setBotId] = useState(shareBot ?? "");
  const [includeReturns, setIncludeReturns] = useState(false);
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const feedScroll = useRef(0);
  const author = authorNameFromEmail(email);
  const demo = useDemoDiscussion(accountId, author);
  const selected = saved.find((bot) => bot.id === botId) ?? saved[0];
  const paper = selected && paperFor?.(selected.id);
  const attachment = paper && paper.snapshot.revisionNumber === selected?.revisionNumber ? paper : null;
  const openedPost = openPostId === demo.post?.id ? demo.post : feed.posts.find((post) => post.id === openPostId);

  function openPost(id: string) {
    feedScroll.current = window.scrollY;
    setOpenPostId(id);
    window.scrollTo(0, 0);
  }

  function closePost() {
    setOpenPostId(null);
    requestAnimationFrame(() => window.scrollTo(0, feedScroll.current));
  }

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!ready || !selected || !body.trim() || feed.posting || (includeReturns && !attachment)) return;
    const posted = await feed.publish({
      authorName: author,
      body,
      marketId: selected.marketId,
      strategy: selected.strategy,
    }, includeReturns && attachment ? {
      botId: selected.id, revisionNumber: selected.revisionNumber, runId: attachment.runId,
      throughSequence: attachment.snapshot.points.at(-1)![2],
    } : undefined);
    if (posted) { setBody(""); setIncludeReturns(false); }
  }

  function renderPost(post: FeedEntry, open = false) {
    const sourceId = feedSourceId(post);
    const isDemo = post.id === demo.post?.id;
    return <PostCard key={post.id} post={post} accountId={accountId} authorName={author} open={open} demo={isDemo}
      onOpen={() => openPost(post.id)} onBack={closePost} ready={ready}
      onFork={isDemo ? undefined : () => onFork(exampleFromPost(post))}
      onDelete={post.userId === accountId ? () => { void feed.remove(post.id); if (open) closePost(); } : undefined}
      onLike={isDemo ? demo.like : () => void feed.like(sourceId)}
      onRepost={isDemo ? undefined : () => void feed.repost(post, author)}
      onComment={isDemo ? demo.comment : (value) => feed.comment(sourceId, author, value)}
      onDeleteComment={isDemo ? demo.removeComment : (id) => void feed.removeComment(sourceId, id)} />;
  }

  return <div className="feed">
    {feed.error && <div className="feed-error">
      <p className="notice error" role="alert">{feed.error}</p>
      {feed.status === "error" && <button className="secondary-button" type="button" onClick={() => void feed.reload()}>Retry</button>}
    </div>}
    {openedPost ? renderPost(openedPost, true) : <>
      <form className="feed-composer" onSubmit={publish}>
        <div className="feed-composer-row">
          <Avatar name={author} />
          <div className="feed-caption">
            <label htmlFor="feed-caption">Share a bot</label>
            <textarea id="feed-caption" value={body} maxLength={feedBodyMax} placeholder="What are you testing?"
              onChange={(event) => setBody(event.target.value)} />
          </div>
        </div>
        <div className="feed-composer-actions">
          {saved.length > 0 ? <label className="feed-bot-picker">
            <SlidersHorizontal size={16} aria-hidden="true" />
            <span>Bot</span>
            <select value={selected?.id ?? ""} onChange={(event) => { setBotId(event.target.value); setIncludeReturns(false); }} disabled={!ready}>
              {saved.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
            </select>
          </label> : <p>Save a bot to share it here</p>}
          <button className="primary-button" type="submit" disabled={!ready || !selected || !body.trim() || feed.posting || (includeReturns && !attachment)}>
            <Send size={16} aria-hidden="true" /> {feed.posting ? "Posting…" : "Post"}
          </button>
        </div>
        {(attachment || includeReturns) && <div className="feed-returns">
          <label><input type="checkbox" checked={includeReturns} onChange={(event) => setIncludeReturns(event.target.checked)} /> Include paper returns</label>
          {includeReturns && (attachment ? <PaperReturnMini snapshot={attachment.snapshot} />
            : <span className="text-muted">Paper returns are unavailable.</span>)}
        </div>}
      </form>

      <section className="feed-timeline" aria-labelledby="feed-timeline-heading">
        <h2 id="feed-timeline-heading">Discussions</h2>
        {feed.status === "loading" && <p className="feed-status" role="status">Loading discussions…</p>}
        {feed.status === "ready" && feed.posts.length === 0 && <p className="feed-status">No community posts yet</p>}
        {feed.posts.map((post) => renderPost(post))}
        {demo.post && renderPost(demo.post)}
      </section>
    </>}
  </div>;
}

function Avatar({ name }: { name: string }) {
  const initials = name.trim().split(/[._\-\s]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("");
  return <span className="feed-avatar" aria-hidden="true">{(initials || "?").toUpperCase()}</span>;
}

function PostCard({ post, accountId, authorName, open, demo, ready, onOpen, onBack, onFork, onDelete, onLike, onRepost, onComment, onDeleteComment }: {
  post: FeedEntry;
  accountId: string;
  authorName: string;
  open: boolean;
  demo: boolean;
  ready: boolean;
  onOpen: () => void;
  onBack: () => void;
  onFork?: () => void;
  onDelete?: () => void;
  onLike: () => void;
  onRepost?: () => void;
  onComment: (body: string) => Promise<boolean>;
  onDeleteComment: (id: string) => void;
}) {
  const reply = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const author = post.originalAuthorName ?? post.authorName;
  const comments = open ? post.comments : post.comments.slice(0, 2);
  const commentCount = post.comments.length;
  const commentsLabel = `${commentCount} ${commentCount === 1 ? "reply" : "replies"}`;

  async function sendComment(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || sending) return;
    setSending(true);
    const saved = await onComment(draft);
    setSending(false);
    if (saved) setDraft("");
  }

  return <article className="feed-post">
    {open && <button className="feed-back" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to discussions</button>}
    <div className="feed-post-content">
      {demo && <p className="feed-demo-label">Demo discussion <span>·</span> Fictional conversation</p>}
      {post.repostOf && <p className="feed-repost-label"><Repeat2 size={16} /> {post.authorName} reposted</p>}
      <header className="feed-post-header">
        <Avatar name={author} />
        <div className="feed-meta">
          <strong>{author}</strong>
          <time dateTime={post.createdAt}>{formatFeedTime(post.createdAt)}</time>
        </div>
        {onDelete && <button className="feed-icon-button" type="button" aria-label={post.repostOf ? "Undo repost" : "Delete post"} onClick={onDelete}>
          <Trash2 size={16} aria-hidden="true" />
        </button>}
      </header>
      <p className="feed-body">{post.body}</p>
      <BotCard strategy={post.strategy} ready={ready} onFork={onFork} />
      {post.paperReturn && <div className="feed-returns">
        <span className="text-muted">Simulated paper return · Version {post.paperReturn.revisionNumber}</span>
        <PaperReturnMini snapshot={post.paperReturn} />
      </div>}
      <div className="feed-actions">
        <button className="feed-action" type="button" onClick={open ? () => reply.current?.focus() : onOpen}>
          <MessageCircle size={16} aria-hidden="true" /> {commentCount ? commentsLabel : "Reply"}
        </button>
        <button className="feed-action" type="button" aria-pressed={post.liked} onClick={onLike}>
          <Heart size={16} aria-hidden="true" fill={post.liked ? "currentColor" : "none"} />
          {post.likeCount ? `${post.likeCount} ${post.likeCount === 1 ? "like" : "likes"}` : "Like"}
        </button>
        {onRepost && <button className="feed-action" type="button" aria-pressed={post.reposted} onClick={onRepost}>
          <Repeat2 size={16} aria-hidden="true" /> {post.repostCount ? `${post.repostCount} ${post.repostCount === 1 ? "repost" : "reposts"}` : "Repost"}
        </button>}
      </div>
    </div>
    {(open || comments.length > 0) && <div className="feed-thread">
      {open && <h2 className="feed-thread-heading">{commentCount ? commentsLabel : "Replies"}</h2>}
      {comments.map((comment) => <Reply key={comment.id} comment={comment}
        onDelete={open && comment.userId === accountId ? () => onDeleteComment(comment.id) : undefined} />)}
      {open ? <form className="feed-reply" onSubmit={sendComment}>
        <Avatar name={authorName} />
        <label>
          <span className="sr-only">Write a reply</span>
          <textarea ref={reply} rows={2} value={draft} maxLength={feedCommentBodyMax}
            placeholder={demo ? "Write a practice reply" : "Write a reply"} onChange={(event) => setDraft(event.target.value)} />
        </label>
        <button className="primary-button" type="submit" disabled={!draft.trim() || sending}>{sending ? "Sending…" : "Reply"}</button>
      </form> : <button className="feed-open-thread" type="button" onClick={onOpen}>
        {commentCount > comments.length ? `View all ${commentCount} replies` : "Open discussion"} <ArrowUpRight size={16} aria-hidden="true" />
      </button>}
    </div>}
  </article>;
}

function Reply({ comment, onDelete }: { comment: FeedComment; onDelete?: () => void }) {
  return <div className="feed-comment">
    <Avatar name={comment.authorName} />
    <div>
      <header className="feed-comment-meta">
        <strong>{comment.authorName}</strong>
        <time dateTime={comment.createdAt}>{formatFeedTime(comment.createdAt)}</time>
        {onDelete && <button className="feed-icon-button" type="button" aria-label="Delete reply" onClick={onDelete}>
          <Trash2 size={16} aria-hidden="true" />
        </button>}
      </header>
      <p>{comment.body}</p>
    </div>
  </div>;
}

function BotCard({ strategy, ready, onFork }: { strategy: StrategySpec; ready: boolean; onFork?: () => void }) {
  return <div className="feed-bot">
    <div className="feed-bot-title">
      <span className="feed-bot-icon"><SlidersHorizontal size={16} aria-hidden="true" /></span>
      <strong>{strategy.name}</strong>
      <span className={`side-tag ${strategy.side}`}><span aria-hidden="true" />{sideLabel(strategy.side)}</span>
    </div>
    {strategy.description && <p>{strategy.description}</p>}
    <ul aria-label="Entry conditions">
      {strategy.entry.conditions.map((condition, index) => <li key={index}>{conditionLabel(condition)}</li>)}
    </ul>
    <div className="feed-bot-footer">
      <p>{strategy.contracts} contracts · {formatMoney(strategy.maxEntryCostCents * centUnits)} cap</p>
      {onFork && <button className="secondary-button" type="button" disabled={!ready} onClick={onFork}>
        <GitFork size={16} aria-hidden="true" /> Use this bot
      </button>}
    </div>
  </div>;
}
