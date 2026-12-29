import type { SupabaseClient } from "@supabase/supabase-js";
import {
  feedComment, feedCommentInput, feedPageSize, feedPost, feedPostInput, feedSourceId,
  type FeedComment, type FeedCommentInput, type FeedPost, type FeedPostInput,
} from "@diskari/core";
import { readBots, sameDocument, type Bot, type BotWorkspace, type WorkspaceStore } from "./persistence";

function stripSync(value: unknown) {
  if (!value || typeof value !== "object" || !Array.isArray((value as { bots?: unknown }).bots)) return value;
  const data = value as { bots: unknown[] };
  return {
    ...data,
    bots: data.bots.map((bot) => {
      if (!bot || typeof bot !== "object") return bot;
      const { syncRevision: _syncRevision, ...rest } = bot as { syncRevision?: unknown };
      return rest;
    }),
  };
}

function syncRevisions(value: unknown) {
  const revisions = new Map<string, number>();
  const bots = value && typeof value === "object" ? (value as { bots?: unknown }).bots : undefined;
  if (!Array.isArray(bots)) return revisions;
  for (const bot of bots) {
    if (!bot || typeof bot !== "object") continue;
    const row = bot as { id?: unknown; syncRevision?: unknown };
    if (typeof row.id === "string" && Number.isInteger(row.syncRevision)) revisions.set(row.id, row.syncRevision as number);
  }
  return revisions;
}

export function createSupabaseWorkspaceStore(client: () => SupabaseClient, _accountId: string): WorkspaceStore {
  let readCount = 0;
  let revisions = new Map<string, number>();
  let lastBots = new Map<string, Bot>();
  let activeId: string | null = null;

  return {
    async read() {
      const request = ++readCount;
      const { data, error } = await client().rpc("read_bot_workspace");
      if (error) throw error;
      const workspace = data == null ? null : readBots(stripSync(data));
      if (data != null && !workspace) throw new Error("The account workspace could not be read.");
      if (request === readCount) {
        revisions = syncRevisions(data);
        lastBots = new Map((workspace?.bots ?? []).map((bot) => [bot.id, bot]));
        activeId = workspace?.activeId ?? null;
      }
      return workspace;
    },
    async write(workspace: BotWorkspace) {
      const seen = new Set<string>();
      for (const bot of workspace.bots) {
        seen.add(bot.id);
        const previous = lastBots.get(bot.id);
        if (previous && sameDocument(previous, bot)) continue;
        const expected = revisions.get(bot.id) ?? 0;
        const { data, error, status } = await client().rpc("save_bot", { p_expected_revision: expected, p_bot: bot });
        if (status === 409) return "conflict";
        if (error) throw error;
        const saved = typeof data === "number" ? data : Number(data);
        if (!Number.isInteger(saved)) throw new Error("Diskari couldn’t confirm the saved bot.");
        revisions.set(bot.id, saved);
        lastBots.set(bot.id, bot);
      }
      for (const id of [...lastBots.keys()]) {
        if (seen.has(id)) continue;
        const { error, status } = await client().rpc("delete_bot", { p_bot_id: id });
        if (status === 409) return "conflict";
        if (error) throw error;
        lastBots.delete(id);
        revisions.delete(id);
      }
      if (workspace.activeId !== activeId) {
        const { error, status } = await client().rpc("set_active_bot", { p_bot_id: workspace.activeId });
        if (status === 409) return "conflict";
        if (error) throw error;
        activeId = workspace.activeId;
      }
      return "saved";
    },
  };
}

const feedColumns = "id, user_id, author_name, body, market_id, strategy, created_at, repost_of, original_author_name, paper_return, revision_number, kalshi_target, source_post_id, follow_up";

type FeedRow = {
  id: string;
  user_id: string;
  author_name: string;
  body: string;
  market_id: string;
  strategy: unknown;
  created_at: string;
  repost_of: string | null;
  original_author_name: string | null;
  paper_return?: unknown;
  revision_number?: number | null;
  kalshi_target?: unknown;
  source_post_id?: string | null;
  source_available?: boolean;
  lineage_id?: string | null;
  public_preview?: boolean;
  follow_up?: unknown;
};

type HydratedRow = FeedRow & {
  like_count?: number;
  liked?: boolean;
  repost_count?: number;
  reply_count?: number;
  viewer_repost_id?: string | null;
  viewer_following?: boolean;
};

type CommentRow = {
  id: string;
  post_id: string;
  user_id: string;
  author_name: string;
  body: string;
  created_at: string;
};

function readFeedPost(row: FeedRow) {
  const parsed = feedPost.safeParse({
    id: row.id,
    userId: row.user_id,
    authorName: row.author_name,
    body: row.body,
    marketId: row.market_id,
    strategy: row.strategy,
    createdAt: row.created_at,
    repostOf: row.repost_of,
    originalAuthorName: row.original_author_name,
    revisionNumber: row.revision_number,
    kalshiTarget: row.kalshi_target,
    sourcePostId: row.source_post_id,
    sourceAvailable: row.source_available,
    lineageId: row.lineage_id,
    publicPreview: row.public_preview,
    followUp: row.follow_up,
    ...(row.paper_return ? { paperReturn: row.paper_return } : {}),
  });
  return parsed.success ? parsed.data : null;
}

function readFeedEntry(row: HydratedRow): FeedEntry | null {
  const post = readFeedPost(row);
  if (!post) return null;
  const viewerRepostId = row.viewer_repost_id ?? null;
  return {
    ...post,
    likeCount: Number(row.like_count ?? 0),
    liked: Boolean(row.liked),
    repostCount: Number(row.repost_count ?? 0),
    replyCount: Number(row.reply_count ?? 0),
    viewerRepostId,
    reposted: viewerRepostId !== null,
    following: row.viewer_following === true,
    comments: [],
  };
}

function readEntries(rows: unknown) {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const entry = readFeedEntry(row as HydratedRow);
    return entry ? [entry] : [];
  });
}

function readFeedComment(row: CommentRow) {
  const parsed = feedComment.safeParse({
    id: row.id,
    postId: row.post_id,
    userId: row.user_id,
    authorName: row.author_name,
    body: row.body,
    createdAt: row.created_at,
  });
  return parsed.success ? parsed.data : null;
}

export type FeedEntry = FeedPost & {
  likeCount: number;
  liked: boolean;
  repostCount: number;
  reposted: boolean;
  replyCount: number;
  viewerRepostId: string | null;
  following: boolean;
  comments: FeedComment[];
};

export type FeedPageCursor = { createdAt: string; id: string };

export function createFeedClient(client: SupabaseClient) {
  return {
    async setPublicPreview(postId: string, enabled: boolean) {
      const { error } = await client.rpc("set_feed_public_preview", { p_post_id: postId, p_enabled: enabled });
      if (error) throw error;
    },
    async timelinePage(tab: "latest" | "following", cursor: FeedPageCursor | null) {
      const { data, error } = await client.rpc(tab === "latest" ? "feed_latest_page" : "feed_following_page", {
        p_before_created_at: cursor?.createdAt ?? null,
        p_before_id: cursor?.id ?? null,
      });
      if (error) throw error;
      const payload = data as { posts?: unknown; has_more?: boolean; cursor?: { created_at?: string; id?: string } | null } | null;
      const next = payload?.cursor?.created_at && payload.cursor.id
        ? { createdAt: payload.cursor.created_at, id: payload.cursor.id }
        : null;
      return { posts: readEntries(payload?.posts), hasMore: Boolean(payload?.has_more), cursor: next };
    },
    async recommendations() {
      const { data, error } = await client.rpc("feed_recommendations");
      if (error) throw error;
      const payload = data as { posts?: unknown; ids?: unknown } | null;
      const ids = Array.isArray(payload?.ids) ? payload.ids.filter((id): id is string => typeof id === "string") : [];
      return { posts: readEntries(payload?.posts), ids };
    },
    async postsByIds(ids: string[]) {
      const { data, error } = await client.rpc("feed_posts_by_ids", { p_ids: ids.slice(0, feedPageSize) });
      if (error) throw error;
      return readEntries((data as { posts?: unknown } | null)?.posts);
    },
    async setFollowing(userId: string, lineageId: string, following: boolean) {
      const follows = client.from("feed_follows");
      const { error } = following
        ? await follows.upsert({ user_id: userId, lineage_id: lineageId }, { ignoreDuplicates: true })
        : await follows.delete().eq("user_id", userId).eq("lineage_id", lineageId);
      if (error) throw error;
    },
    async replyPage(postId: string, cursor: FeedPageCursor | null) {
      const { data, error } = await client.rpc("feed_reply_page", {
        p_post_id: postId,
        p_before_created_at: cursor?.createdAt ?? null,
        p_before_id: cursor?.id ?? null,
      });
      if (error) throw error;
      const payload = data as { replies?: CommentRow[]; has_more?: boolean } | null;
      const comments = (payload?.replies ?? []).flatMap((row) => {
        const comment = readFeedComment(row);
        return comment ? [comment] : [];
      });
      return { comments, hasMore: Boolean(payload?.has_more) };
    },
    async create(input: FeedPostInput) {
      const parsed = feedPostInput.parse(input);
      const args = {
        p_author_name: parsed.authorName, p_body: parsed.body, p_bot_id: parsed.botId,
        p_revision_number: parsed.revisionNumber,
        p_run_id: parsed.returns?.runId, p_through_sequence: parsed.returns?.throughSequence,
      };
      const comparison = parsed.comparison;
      const request = comparison ? client.rpc("publish_feed_comparison", {
        ...args, p_source_id: comparison.sourceId, p_tested_strategy: comparison.testedStrategy,
        p_original_strategy: comparison.originalStrategy, p_replay: comparison.replay,
      }) : client.rpc("publish_feed_bot", args);
      const { data, error } = await request.single();
      if (error) {
        if (comparison && error.code === "22023") throw new Error(error.message);
        throw error;
      }
      const post = readFeedPost(data as FeedRow);
      if (!post) throw new Error("Diskari couldn’t read the post it saved.");
      return post;
    },
    async repost(userId: string, authorName: string, source: FeedPost) {
      const { data, error } = await client.from("feed_posts").insert({
        user_id: userId,
        author_name: authorName.trim(),
        repost_of: feedSourceId(source),
      }).select(feedColumns).single();
      if (error) throw error;
      const post = readFeedPost(data as FeedRow);
      if (!post) throw new Error("Diskari couldn’t read the post it saved.");
      return { ...post, sourceAvailable: source.sourceAvailable, lineageId: source.lineageId, publicPreview: source.publicPreview };
    },
    async remove(id: string) {
      const { data, error } = await client.from("feed_posts").delete().eq("id", id).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Diskari couldn’t delete that post.");
    },
    async like(userId: string, postId: string) {
      const { error } = await client.from("feed_likes").insert({ user_id: userId, post_id: postId });
      if (error) throw error;
    },
    async unlike(userId: string, postId: string) {
      const { error } = await client.from("feed_likes").delete().eq("user_id", userId).eq("post_id", postId);
      if (error) throw error;
    },
    async comment(userId: string, input: FeedCommentInput) {
      const parsed = feedCommentInput.parse(input);
      const { data, error } = await client.from("feed_comments").insert({
        user_id: userId,
        post_id: parsed.postId,
        author_name: parsed.authorName,
        body: parsed.body,
      }).select("id, post_id, user_id, author_name, body, created_at").single();
      if (error) throw error;
      const comment = readFeedComment(data as CommentRow);
      if (!comment) throw new Error("Diskari couldn’t read the comment it saved.");
      return comment;
    },
    async removeComment(id: string) {
      const { data, error } = await client.from("feed_comments").delete().eq("id", id).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Diskari couldn’t delete that comment.");
    },
  };
}
