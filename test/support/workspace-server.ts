import { starterStrategy, toDraft } from "../../packages/core/src";
import { btc15mBot, type BotWorkspace } from "../../packages/workspace/src/persistence";

export const accountId = "00000000-0000-4000-8000-000000000001";
export const starterId = "initial-closing-bell";
const marketId = "rate-decision";
const otherUser = "10000000-0000-4000-8000-000000000001";
const otherPost = "20000000-0000-4000-8000-000000000001";
const createdAt = "2025-03-19T19:00:00Z";

export function savedWorkspace(compare = false): BotWorkspace {
  const revisions = [{ number: 1, savedAt: 0, strategy: starterStrategy }];
  if (compare) revisions.push({ number: 2, savedAt: 1, strategy: { ...starterStrategy, contracts: 5 } });
  return { version: 1, activeId: starterId, bots: [{
    id: starterId, suggestedMarketId: marketId, draft: toDraft(revisions.at(-1)!.strategy), revisions,
  }, btc15mBot] };
}

export function workspaceServer(workspace: BotWorkspace = savedWorkspace()) {
  let revision = 1;
  const writes: BotWorkspace[] = [];
  const posts = [{
    id: otherPost, user_id: otherUser, author_name: "fellow.reader",
    body: "Try a smaller position in the final hour.", market_id: marketId,
    strategy: { ...starterStrategy, side: "no" }, created_at: createdAt,
    repost_of: null as string | null, original_author_name: null as string | null,
  }];
  let comments: { id: string; post_id: string; user_id: string; author_name: string; body: string; created_at: string }[] = [];
  let likes: { post_id: string; user_id: string }[] = [];
  const fail = { read: false, feed: false, conflict: false };
  let inserts = 0;
  const nextId = () => "30000000-0000-4000-8000-" + String(++inserts).padStart(12, "0");

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const deletedId = url.searchParams.get("id")?.slice(3);
    if (path.endsWith("/bot_workspaces") && method === "GET") {
      if (fail.read) return Response.json({ message: "Read unavailable" }, { status: 500 });
      return Response.json([{ workspace, revision }]);
    }
    if (path.endsWith("/rpc/save_bot_workspace") && method === "POST") {
      if (fail.conflict) return Response.json({ message: "Workspace revision conflict" }, { status: 409 });
      workspace = body.workspace_data;
      writes.push(workspace);
      return Response.json(++revision);
    }
    if (path.endsWith("/feed_posts")) {
      if (method === "GET") {
        if (fail.feed) return Response.json({ message: "Feed unavailable" }, { status: 500 });
        return Response.json(url.searchParams.has("repost_of") ? posts.filter(({ repost_of }) => repost_of) : posts);
      }
      if (method === "POST") {
        const saved = { repost_of: null, original_author_name: null, ...body, id: nextId(), created_at: createdAt };
        posts.unshift(saved);
        return Response.json(saved, { status: 201 });
      }
      if (method === "DELETE") {
        const index = posts.findIndex(({ id }) => id === deletedId);
        return Response.json(index < 0 ? [] : posts.splice(index, 1).map(({ id }) => ({ id })));
      }
    }
    if (path.endsWith("/feed_likes")) {
      if (method === "GET") return Response.json(likes);
      if (method === "POST") likes.push(body);
      if (method === "DELETE") likes = likes.filter(({ post_id }) => post_id !== url.searchParams.get("post_id")?.slice(3));
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/feed_comments")) {
      if (method === "GET") return Response.json(comments);
      if (method === "POST") {
        const saved = { ...body, id: nextId(), created_at: createdAt };
        comments.push(saved);
        return Response.json(saved, { status: 201 });
      }
      if (method === "DELETE") {
        comments = comments.filter(({ id }) => id !== deletedId);
        return Response.json([{ id: deletedId }]);
      }
    }
    throw new Error("Unexpected Supabase request: " + method + " " + path);
  };

  return { fetch, writes, fail };
}
