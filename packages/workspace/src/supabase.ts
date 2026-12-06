import type { SupabaseClient } from "@supabase/supabase-js";
import {
  feedComment, feedCommentInput, feedPageSize, feedPost, feedPostInput, feedSourceId,
  type FeedComment, type FeedCommentInput, type FeedPost, type FeedPostInput,
} from "@diskari/core";
import type { BotWorkspace, WorkspaceStore } from "./persistence";

export function createSupabaseWorkspaceStore(client: () => SupabaseClient, accountId: string): WorkspaceStore {
  let revision = 0;
  let readCount = 0;

  return {
    async read() {
      const request = ++readCount;
      const { data, error } = await client()
        .from("bot_workspaces")
        .select("workspace, revision")
        .eq("user_id", accountId)
        .maybeSingle();
      if (error) throw error;
      if (request === readCount) revision = data?.revision ?? 0;
      return data?.workspace ?? null;
    },
    async write(workspace: BotWorkspace) {
      const { data, error, status } = await client().rpc("save_bot_workspace", {
        account_id: accountId,
        expected_revision: revision,
        workspace_data: workspace,
      });
      if (status === 409) return "conflict";
      if (error) throw error;
      revision = data;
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

type HydratedRow = FeedRow & {
  like_count?: number;
  liked?: boolean;
  repost_count?: number;
  reply_count?: number;
  viewer_repost_id?: string | null;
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
  comments: FeedComment[];
};

export type FeedPageCursor = { createdAt: string; id: string };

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
    async latestPage(cursor: FeedPageCursor | null) {
      const { data, error } = await client.rpc("feed_latest_page", {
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
