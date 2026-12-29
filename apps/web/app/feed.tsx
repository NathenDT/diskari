"use client";

import { ArrowLeft, ArrowRight, Check, GitFork, Heart, MessageCircle, Plus, Repeat2, SquarePen, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  authorNameFromEmail, centUnits, conditionLabel, describeFeedFollowUp, exampleFromPost, feedBodyMax, feedCommentBodyMax, feedSourceId,
  formatFeedTime, formatMoney, sideLabel, type CommunityExample, type FeedComment, type FeedPost,
} from "@diskari/core";
import { comparisonToPublish, feedTabLabels, feedTabs, replayVersionLabel, savedBotSnapshots, useDemoDiscussion, useFeed, useOpenFeedSuggestion,
  type Bot, type FeedEntry, type FeedTab, type FeedThread, type ReplayShare, type useBotHosting } from "@diskari/workspace";
import { PaperReturnMini } from "./chart";
import { FeedPublicLink } from "./feed-public-link";
import { createClient } from "../utils/supabase/client";

export function Feed({ onFork, ready, bots, accountId, email, shareBot, paperFor, postId, comparisonId, comparisonShare, clearComparison }: {
  onFork: (example: CommunityExample) => void;
  ready: boolean;
  bots: Bot[];
  accountId: string;
  email: string;
  shareBot?: string;
  postId?: string;
  comparisonId?: string;
  comparisonShare?: (ReplayShare & { id: string }) | null;
  clearComparison?: () => void;
  paperFor?: ReturnType<typeof useBotHosting>["returns"];
}) {
  const router = useRouter();
  const client = useMemo(() => createClient(), []);
  const feed = useFeed(client, accountId, postId);
  const saved = useMemo(() => savedBotSnapshots(bots), [bots]);
  const [body, setBody] = useState("");
  const [composing, setComposing] = useState(Boolean(shareBot || comparisonId));
  const [sharingComparison, setSharingComparison] = useState(Boolean(comparisonId));
  const [includeReplay, setIncludeReplay] = useState(false);
  const composeButton = useRef<HTMLButtonElement>(null);
  const [botId, setBotId] = useState(shareBot ?? "");
  const [includeReturns, setIncludeReturns] = useState(false);
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const positions = useRef<Record<FeedTab, number>>({ recommended: 0, latest: 0, following: 0 });
  const pendingScroll = useRef<number | null>(null);
  const forceTop = useRef(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const author = authorNameFromEmail(email);
  const demo = useDemoDiscussion(accountId, author);
  const share = sharingComparison && comparisonShare?.id === comparisonId ? comparisonShare : undefined;
  const selected = share ? { id: share.botId, name: share.revision.strategy.name, revisionNumber: share.revision.number }
    : sharingComparison ? undefined : saved.find((bot) => bot.id === botId) ?? saved[0];
  const paper = selected && paperFor?.(selected.id);
  const attachment = paper && paper.snapshot.revisionNumber === selected?.revisionNumber ? paper : null;
  const openedPost = postId ? feed.focused : openPostId === demo.post?.id ? demo.post
    : feed.findPost(openPostId);
  const suggestion = useOpenFeedSuggestion(client, openedPost?.id);
  const canPost = ready && selected && (body.trim() || share) && !feed.posting && (!includeReturns || attachment);
  const timelineDone = feed.status === "ready" && !feed.hasMore && !feed.loadingMore && feed.pageError === null;

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (forceTop.current && feed.tab === "latest") {
        forceTop.current = false;
        pendingScroll.current = null;
        window.scrollTo(0, 0);
        return;
      }
      if (pendingScroll.current === null) return;
      const top = pendingScroll.current;
      pendingScroll.current = null;
      window.scrollTo(0, top);
    });
    return () => cancelAnimationFrame(frame);
  }, [feed.tab]);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || openedPost || !feed.hasMore || feed.loadingMore || feed.pageError === "more") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void feed.loadMore();
    }, { rootMargin: "400px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [openedPost, feed.hasMore, feed.loadingMore, feed.pageError, feed.loadMore, feed.tab, feed.posts.length]);

  function switchTab(next: FeedTab) {
    if (next === feed.tab) return;
    positions.current[feed.tab] = window.scrollY;
    pendingScroll.current = positions.current[next];
    feed.selectTab(next);
  }

  function openPost(id: string) {
    positions.current[feed.tab] = window.scrollY;
    setOpenPostId(id);
    const post = id === demo.post?.id ? demo.post
      : feed.findPost(id);
    if (post && id !== demo.post?.id) void feed.openThread(feedSourceId(post));
    window.scrollTo(0, 0);
  }

  function closePost() {
    if (postId) { router.replace("/feed"); return; }
    setOpenPostId(null);
    const top = positions.current[feed.tab];
    requestAnimationFrame(() => window.scrollTo(0, top));
  }

  function refresh() {
    positions.current[feed.tab] = 0;
    window.scrollTo(0, 0);
    void feed.reload();
  }

  function closeComposer() {
    setComposing(false);
    if (sharingComparison) {
      setSharingComparison(false);
      setIncludeReplay(false);
      setIncludeReturns(false);
      setBody("");
      clearComparison?.();
    }
    requestAnimationFrame(() => composeButton.current?.focus());
  }

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!canPost || !selected) return;
    forceTop.current = true;
    positions.current.latest = 0;
    const posted = await feed.publish({
      authorName: author,
      body,
      botId: selected.id,
      revisionNumber: selected.revisionNumber,
      comparison: share ? comparisonToPublish(share, includeReplay) : undefined,
      returns: includeReturns && attachment ? {
        runId: attachment.runId, throughSequence: attachment.snapshot.points.at(-1)![2],
      } : undefined,
    });
    if (posted) {
      setBody("");
      setIncludeReturns(false);
      closeComposer();
      window.scrollTo(0, 0);
    } else forceTop.current = false;
  }

  function renderPost(post: FeedEntry, open = false) {
    const sourceId = feedSourceId(post);
    const isDemo = post.id === demo.post?.id;
    return <PostCard key={post.id} post={post} accountId={accountId} authorName={author} open={open} demo={isDemo}
      thread={open && !isDemo ? feed.threads[sourceId] : undefined}
      onOpen={() => openPost(post.id)} onBack={closePost} ready={ready}
      onFork={isDemo ? undefined : () => onFork(exampleFromPost(post))}
      onPublicPreview={!isDemo && !post.repostOf && post.userId === accountId
        ? (enabled) => feed.setPublicPreview(post.id, enabled) : undefined}
      onDelete={post.userId === accountId ? () => { void feed.remove(post.id); if (open) closePost(); } : undefined}
      onLike={isDemo ? demo.like : () => void feed.like(sourceId)}
      onRepost={isDemo ? undefined : () => void feed.repost(post, author)}
      onFollow={accountId && post.lineageId ? () => void feed.toggleFollow(post) : undefined}
      followPending={Boolean(post.lineageId && feed.changingFollows.has(post.lineageId))}
      onComment={isDemo ? demo.comment : (value) => feed.comment(sourceId, author, value)}
      onDeleteComment={isDemo ? demo.removeComment : (id) => void feed.removeComment(sourceId, id)}
      onTrySuggestion={!isDemo && !post.repostOf && post.userId === accountId ? (replyId) => {
        void suggestion.open(replyId, (bot, { postId, replyId }) => {
          router.push(`/bots/${encodeURIComponent(bot)}?${new URLSearchParams({ postId, replyId })}`);
        });
      } : undefined}
      suggestionOpening={suggestion.opening} suggestionError={suggestion.error}
      onLoadOlder={!isDemo ? () => void feed.loadOlderReplies(sourceId) : undefined}
      onRetryReplies={!isDemo ? () => void feed.openThread(sourceId) : undefined} />;
  }

  const showBanner = feed.error !== "" && (feed.posts.length === 0 || feed.pageError === null);

  return <div className="feed">
    {showBanner && <div className="feed-error">
      <p className="notice error" role="alert">{feed.error}</p>
      {feed.posts.length === 0 && <button className="secondary-button" type="button" onClick={() => void feed.reload()}>Retry</button>}
    </div>}
    {openedPost ? renderPost(openedPost, true) : postId ? <section className="feed-post screen-stack">
      <button className="feed-back" type="button" onClick={closePost}><ArrowLeft size={16} /> Back to discussions</button>
      <p className="feed-status" role="status">{feed.focusStatus === "loading" ? "Loading discussion…"
        : feed.focusStatus === "error" ? "Diskari couldn’t load the discussion." : "This post is unavailable."}</p>
      {feed.focusStatus === "error" && <button className="secondary-button" type="button" onClick={() => void feed.loadFocused()}>Retry</button>}
    </section> : <>
      {composing ? <form className="feed-composer" onSubmit={publish}>
        <div className="feed-composer-row">
          <Avatar name={author} />
          <div className="feed-caption">
            <label htmlFor="feed-caption">{sharingComparison ? "Share tested revision" : "Share a bot"}</label>
            <textarea id="feed-caption" value={body} maxLength={feedBodyMax} placeholder={sharingComparison ? "Add a note (optional)" : "What are you testing?"} autoFocus
              onChange={(event) => setBody(event.target.value)} />
          </div>
        </div>
        <div className="feed-composer-actions">
          {share ? <strong>{share.revision.strategy.name} · {replayVersionLabel(share.revision.number)}</strong>
            : sharingComparison ? <p>Run the comparison again to share it.</p> : saved.length > 0 ? <label className="feed-bot-picker">
            <span>Bot</span>
            <select value={selected?.id ?? ""} onChange={(event) => { setBotId(event.target.value); setIncludeReturns(false); }} disabled={!ready}>
              {saved.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
            </select>
          </label> : <p>Save a bot to share it here</p>}
          <div className="button-row">
            <button className="secondary-button" type="button" disabled={feed.posting} onClick={closeComposer}>Cancel</button>
            <button className="primary-button" type="submit" disabled={!canPost}>
              {feed.posting ? "Posting…" : "Post"}
            </button>
          </div>
        </div>
        {(attachment || includeReturns) && <div className="feed-returns">
          <label><input type="checkbox" checked={includeReturns} onChange={(event) => setIncludeReturns(event.target.checked)} /> Include paper returns</label>
          {includeReturns && !share && (attachment ? <PaperReturnMini snapshot={attachment.snapshot} />
            : <span className="text-muted">Paper returns are unavailable.</span>)}
        </div>}
        {share && <div className="feed-returns">
          {share.followUp.replay ? <label><input type="checkbox" checked={includeReplay}
            onChange={(event) => setIncludeReplay(event.target.checked)} disabled={feed.posting} /> Include historical replay comparison</label>
            : <p className="text-muted">Only comparisons on Diskari’s built-in sample quotes can be attached.</p>}
          <section className="feed-follow-up" aria-label="Post preview">
            <h2>Post preview</h2>
            <strong>{author}</strong>
            {body.trim() && <p className="feed-body">{body.trim()}</p>}
            <BotCard post={{ strategy: share.revision.strategy, kalshiTarget: share.revision.kalshiTarget,
              paperReturn: includeReturns ? attachment?.snapshot : undefined }} ready={false} />
            <FollowUpDetails post={{ strategy: share.revision.strategy, revisionNumber: share.revision.number,
              followUp: { ...share.followUp, replay: includeReplay ? share.followUp.replay : undefined } }} />
          </section>
        </div>}
      </form> : <button className="feed-composer feed-composer-trigger" type="button" aria-label="Share a bot"
        ref={composeButton} onClick={() => setComposing(true)}>
        <SquarePen size={18} aria-hidden="true" />
        <strong>Share a bot</strong>
        <span className="compose-hint">What are you testing?</span>
        <span className="compose-arrow"><ArrowRight size={18} aria-hidden="true" /></span>
      </button>}

      <div className="feed-toolbar">
        <div className="segmented" role="tablist" aria-label="Feed">
          {feedTabs.map((tab) => <button key={tab} type="button" role="tab" aria-selected={feed.tab === tab}
            onClick={() => switchTab(tab)}>{feedTabLabels[tab]}</button>)}
        </div>
        <button className="secondary-button" type="button" onClick={refresh} disabled={feed.refreshing || (feed.status === "loading" && feed.posts.length === 0)}>
          {feed.refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <section className="feed-timeline" aria-labelledby="feed-timeline-heading">
        <h2 id="feed-timeline-heading" className="sr-only">Discussions</h2>
        {feed.status === "loading" && feed.posts.length === 0 && <p className="feed-status" role="status">Loading discussions…</p>}
        {timelineDone && feed.posts.length === 0 && <p className="feed-status">
          {feed.tab === "following" ? "Follow a bot to see its published revisions and comparisons here." : "No community posts yet"}
        </p>}
        {feed.posts.map((post) => renderPost(post))}
        {feed.loadingMore && <p className="feed-status" role="status">Loading discussions…</p>}
        {feed.pageError === "more" && <div className="feed-more">
          <p className="notice error" role="alert">{feed.error}</p>
          <button className="secondary-button" type="button" onClick={() => void feed.retryPage()}>Retry</button>
        </div>}
        {feed.pageError === "load" && feed.posts.length > 0 && <div className="feed-more">
          <p className="notice error" role="alert">{feed.error}</p>
          <button className="secondary-button" type="button" onClick={refresh}>Retry</button>
        </div>}
        {feed.hasMore && !feed.loadingMore && feed.pageError !== "more" && <div className="feed-more">
          <button className="secondary-button" type="button" onClick={() => void feed.loadMore()}>Load more</button>
        </div>}
        {timelineDone && feed.tab !== "following" && demo.post && renderPost(demo.post)}
        {timelineDone && feed.tab === "recommended" && <div className="feed-more">
          <button className="secondary-button" type="button" onClick={() => switchTab("latest")}>View latest</button>
        </div>}
        {feed.hasMore && feed.pageError !== "more" && <div ref={sentinel} className="feed-sentinel" />}
      </section>
    </>}
  </div>;
}

function Avatar({ name }: { name: string }) {
  const initials = name.trim().split(/[._\-\s]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("");
  return <span className="feed-avatar" aria-hidden="true">{(initials || "?").toUpperCase()}</span>;
}

function PostCard({ post, accountId, authorName, open, demo, thread, ready, onOpen, onBack, onFork, onPublicPreview, onDelete,
  onLike, onRepost, onFollow, followPending, onComment, onDeleteComment, onTrySuggestion, suggestionOpening, suggestionError,
  onLoadOlder, onRetryReplies }: {
  post: FeedEntry;
  accountId: string;
  authorName: string;
  open: boolean;
  demo: boolean;
  thread?: FeedThread;
  ready: boolean;
  onOpen: () => void;
  onBack: () => void;
  onFork?: () => void;
  onPublicPreview?: (enabled: boolean) => Promise<boolean>;
  onDelete?: () => void;
  onLike: () => void;
  onRepost?: () => void;
  onFollow?: () => void;
  followPending: boolean;
  onComment: (body: string) => Promise<boolean>;
  onDeleteComment: (id: string) => void;
  onTrySuggestion?: (id: string) => void;
  suggestionOpening?: boolean;
  suggestionError?: string;
  onLoadOlder?: () => void;
  onRetryReplies?: () => void;
}) {
  const reply = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const author = post.originalAuthorName ?? post.authorName;
  const commentCount = post.replyCount;
  const commentsLabel = `${commentCount} ${commentCount === 1 ? "reply" : "replies"}`;
  const replies = demo ? post.comments : (thread?.comments ?? []);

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
      {post.body && <p className="feed-body">{post.body}</p>}
      <BotCard post={post} ready={ready} onFork={onFork} />
      <FollowUpDetails post={post} />
      {onPublicPreview && <FeedPublicLink postId={post.id} enabled={Boolean(post.publicPreview)} onChange={onPublicPreview} />}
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
        {onFollow && <button className="feed-action" type="button" onClick={onFollow} disabled={followPending}>
          {post.following ? <Check size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
          {post.following ? "Unfollow bot" : "Follow bot"}
        </button>}
      </div>
    </div>
    {open && <div className="feed-thread">
      <h2 className="feed-thread-heading">{commentCount ? commentsLabel : "Replies"}</h2>
      {thread?.status === "loading" && <p className="feed-status" role="status">Loading replies…</p>}
      {thread?.status === "error" && <div className="feed-more">
        <p className="notice error" role="alert">Diskari couldn’t load those replies.</p>
        <button className="secondary-button" type="button" onClick={onRetryReplies}>Retry</button>
      </div>}
      {thread?.hasOlder && !thread.loadingOlder && !thread.olderError && <div className="feed-more">
        <button className="secondary-button" type="button" onClick={onLoadOlder}>Load older replies</button>
      </div>}
      {thread?.loadingOlder && <p className="feed-status" role="status">Loading older replies…</p>}
      {thread?.olderError && <div className="feed-more">
        <p className="notice error" role="alert">Diskari couldn’t load those replies.</p>
        <button className="secondary-button" type="button" onClick={onLoadOlder}>Retry</button>
      </div>}
      {replies.map((comment) => <Reply key={comment.id} comment={comment}
        onTrySuggestion={onTrySuggestion ? () => onTrySuggestion(comment.id) : undefined}
        suggestionDisabled={!ready || suggestionOpening}
        onDelete={comment.userId === accountId ? () => onDeleteComment(comment.id) : undefined} />)}
      {suggestionError && <p className="notice error" role="alert">{suggestionError}</p>}
      <form className="feed-reply" onSubmit={sendComment}>
        <Avatar name={authorName} />
        <label>
          <span className="sr-only">Write a reply</span>
          <textarea ref={reply} rows={2} value={draft} maxLength={feedCommentBodyMax}
            placeholder={demo ? "Write a practice reply" : "Write a reply"} onChange={(event) => setDraft(event.target.value)} />
        </label>
        <button className="primary-button" type="submit" disabled={!draft.trim() || sending}>{sending ? "Sending…" : "Reply"}</button>
      </form>
    </div>}
  </article>;
}

function Reply({ comment, onDelete, onTrySuggestion, suggestionDisabled }: {
  comment: FeedComment; onDelete?: () => void; onTrySuggestion?: () => void; suggestionDisabled?: boolean;
}) {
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
      {onTrySuggestion && <button className="feed-action" type="button" disabled={suggestionDisabled} onClick={onTrySuggestion}>Try this suggestion</button>}
    </div>
  </div>;
}

function FollowUpDetails({ post }: {
  post: Pick<FeedPost, "strategy" | "revisionNumber" | "followUp" | "sourcePostId" | "sourceAvailable">;
}) {
  if (!post.followUp) return null;
  const { credit, changes, evidence } = describeFeedFollowUp(post.followUp, post.strategy);
  const version = replayVersionLabel(post.revisionNumber ?? 0);
  return <div className="feed-follow-up">
    <p>{credit}{post.sourceAvailable && post.sourcePostId && <> · <Link href={`/feed?post=${post.sourcePostId}`}>View source post</Link></>}</p>
    <strong>{version} strategy changes</strong>
    {changes.length ? <dl className="changes">{changes.map(({ label, before, after }) => <div key={label}>
      <dt>{label}</dt><dd><span>Original · {before || "—"}</span><span>{version} · {after || "—"}</span></dd>
    </div>)}</dl> : <p>No strategy changes.</p>}
    {evidence && <section className="feed-follow-up" aria-label="Historical replay comparison">
      <strong>Historical replay comparison</strong>
      <p>{evidence.dataset}</p><p>{evidence.dates}</p><p>{evidence.assumptions}</p>
      <dl className="changes">
        <div><dt>Original</dt><dd>{evidence.original}</dd></div>
        <div><dt>{version}</dt><dd>{evidence.tested}</dd></div>
      </dl>
    </section>}
  </div>;
}

function BotCard({ post, ready, onFork }: {
  post: Pick<FeedPost, "strategy" | "paperReturn" | "kalshiTarget">; ready: boolean; onFork?: () => void;
}) {
  const { strategy, paperReturn, kalshiTarget } = post;
  return <div className={`feed-bot${paperReturn ? " has-paper-return" : ""}`}>
    <div className="feed-bot-rules">
      <div className="feed-bot-title">
        <strong>{strategy.name}</strong>
        <span className={`side-tag ${strategy.side}`}><span aria-hidden="true" />{sideLabel(strategy.side)}</span>
      </div>
      {strategy.description && <p>{strategy.description}</p>}
      {kalshiTarget && <p>{kalshiTarget.title} · {kalshiTarget.ticker}</p>}
      <span className="feed-entry-label">Entry rules</span>
      <ul aria-label="Entry conditions">
        {strategy.entry.conditions.map((condition, index) => <li key={index}>{conditionLabel(condition)}</li>)}
      </ul>
      <div className="feed-bot-footer">
        <p>{strategy.contracts} {strategy.contracts === 1 ? "contract" : "contracts"} · {formatMoney(strategy.maxEntryCostCents * centUnits)} cap</p>
        {onFork && <button className="secondary-button" type="button" disabled={!ready} onClick={onFork}>
          <GitFork size={16} aria-hidden="true" /> Use this bot
        </button>}
      </div>
    </div>
    {paperReturn && <div className="feed-paper-return">
      <PaperReturnMini snapshot={paperReturn} wide />
    </div>}
  </div>;
}
