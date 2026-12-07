import type { SupabaseClient } from "@supabase/supabase-js";
import {
  feedComment, feedCommentInput, feedPost, feedPostInput, feedSourceId,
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

const feedColumns = "id, user_id, author_name, body, market_id, strategy, created_at, repost_of, original_author_name, paper_return";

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
    ...(row.paper_return ? { paperReturn: row.paper_return } : {}),
  });
  return parsed.success ? parsed.data : null;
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
  comments: FeedComment[];
};

export type FeedReturnSource = {
  botId: string;
  revisionNumber: number;
  runId: string;
  throughSequence: number;
};

export function createFeedClient(client: SupabaseClient) {
  async function insertPost(row: Record<string, unknown>) {
    const { data, error } = await client.from("feed_posts").insert(row).select(feedColumns).single();
    if (error) throw error;
    const post = readFeedPost(data as FeedRow);
    if (!post) throw new Error("Diskari couldn’t read the post it saved.");
    return post;
  }

  return {
    async list(accountId: string): Promise<FeedEntry[]> {
      const { data, error } = await client
        .from("feed_posts")
        .select(feedColumns)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      const posts = (data ?? []).flatMap((row) => {
        const post = readFeedPost(row as FeedRow);
        return post ? [post] : [];
      });
      const sourceIds = [...new Set(posts.map(feedSourceId))];
      if (!sourceIds.length) return [];
      const [likes, comments, reposts] = await Promise.all([
        client.from("feed_likes").select("post_id, user_id").in("post_id", sourceIds),
        client.from("feed_comments").select("id, post_id, user_id, author_name, body, created_at").in("post_id", sourceIds).order("created_at", { ascending: true }),
        client.from("feed_posts").select("user_id, repost_of").in("repost_of", sourceIds),
      ]);
      if (likes.error) throw likes.error;
      if (comments.error) throw comments.error;
      if (reposts.error) throw reposts.error;
      const likeRows = likes.data ?? [];
      const commentRows = (comments.data ?? []).flatMap((row) => {
        const comment = readFeedComment(row as CommentRow);
        return comment ? [comment] : [];
      });
      const repostRows = (reposts.data ?? []) as { user_id: string; repost_of: string }[];
      return posts.map((post) => {
        const sourceId = feedSourceId(post);
        const postComments = commentRows.filter((comment) => comment.postId === sourceId);
        return {
          ...post,
          likeCount: likeRows.filter((like) => like.post_id === sourceId).length,
          liked: likeRows.some((like) => like.post_id === sourceId && like.user_id === accountId),
          repostCount: repostRows.filter((repost) => repost.repost_of === sourceId).length,
          reposted: repostRows.some((repost) => repost.repost_of === sourceId && repost.user_id === accountId),
          comments: postComments,
        };
      });
    },
    async create(userId: string, input: FeedPostInput, returns?: FeedReturnSource) {
      const parsed = feedPostInput.parse(input);
      if (returns) {
        const { data, error } = await client.rpc("publish_feed_bot_with_returns", {
          p_author_name: parsed.authorName, p_body: parsed.body, p_bot_id: returns.botId,
          p_revision_number: returns.revisionNumber, p_run_id: returns.runId, p_through_sequence: returns.throughSequence,
        }).single();
        if (error) throw error;
        const post = readFeedPost(data as FeedRow);
        if (!post) throw new Error("Diskari couldn’t read the post it saved.");
        return post;
      }
      return insertPost({
        user_id: userId,
        author_name: parsed.authorName,
        body: parsed.body,
        market_id: parsed.marketId,
        strategy: parsed.strategy,
      });
    },
    async repost(userId: string, authorName: string, source: FeedPost) {
      const parsed = feedPostInput.parse({
        authorName,
        body: source.body,
        marketId: source.marketId,
        strategy: source.strategy,
      });
      return insertPost({
        user_id: userId,
        author_name: parsed.authorName,
        body: parsed.body,
        market_id: parsed.marketId,
        strategy: parsed.strategy,
        repost_of: feedSourceId(source),
        original_author_name: source.originalAuthorName ?? source.authorName,
      });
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
