// @vitest-environment jsdom

import { starterStrategy } from "@diskari/core";
import { createClient } from "@supabase/supabase-js";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDemoDiscussion } from "./demo-discussion";
import { savedBotSnapshots, useFeed } from "./feed";
import { starter, type BotWorkspace } from "./persistence";
import { createFeedClient, createSupabaseWorkspaceStore } from "./supabase";
import { deferred } from "../../../test/support/deferred";

afterEach(cleanup);

const accountId = "00000000-0000-4000-8000-000000000001";
const otherId = "00000000-0000-4000-8000-000000000002";
const postId = "00000000-0000-4000-8000-000000000010";
const repostId = "00000000-0000-4000-8000-000000000011";
const separateId = "00000000-0000-4000-8000-000000000012";
const commentId = "00000000-0000-4000-8000-000000000020";
const createdAt = "2025-03-19T19:00:00Z";
const post = {
  id: postId, user_id: otherId, author_name: "Reader", body: "Compare these fills.",
  market_id: starter.suggestedMarketId, strategy: starterStrategy, created_at: createdAt,
  repost_of: null, original_author_name: null,
};
const repost = { ...post, id: repostId, user_id: accountId, author_name: "Tester", repost_of: postId, original_author_name: "Reader" };
const reply = { id: commentId, post_id: postId, user_id: accountId, author_name: "Tester", body: "Nice replay", created_at: createdAt };
const input = { authorName: "Tester", body: "Look at this replay", botId: starter.id, revisionNumber: 1 };
const unavailable = () => Response.json({ message: "Unavailable", code: "test" }, { status: 503 });

function hydrated(row: typeof post | typeof repost, extras: Record<string, unknown> = {}) {
  return {
    like_count: 0, liked: false, repost_count: 0, reply_count: 0, viewer_repost_id: null,
    ...row, ...extras,
  };
}

function fakeServer() {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (url) => {
    throw new Error("Unexpected Supabase call to " + String(url));
  });
  const client = createClient("https://diskari.test", "test-token", {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false, storageKey: crypto.randomUUID() },
    db: { retry: false },
    global: { fetch },
  });
  return { client, fetch };
}

describe("account workspace queries", () => {
  const workspace: BotWorkspace = { version: 1, bots: [starter], activeId: starter.id };

  function stored(syncRevision: number) {
    return { ...workspace, bots: workspace.bots.map((bot) => ({ ...bot, syncRevision })) };
  }

  it("keeps the newest read and saves one bot with its own revision", async () => {
    const { client, fetch } = fakeServer();
    const older = deferred<Response>();
    fetch.mockReturnValueOnce(older.promise).mockResolvedValueOnce(Response.json(stored(4)));
    const store = createSupabaseWorkspaceStore(() => client, accountId);
    const firstRead = store.read();
    expect(await store.read()).toEqual(workspace);
    older.resolve(Response.json(stored(2)));
    await firstRead;
    expect(String(fetch.mock.calls[0][0])).toContain("/rpc/read_bot_workspace");

    const renamed = {
      ...workspace,
      bots: [{ ...workspace.bots[0], draft: { ...workspace.bots[0].draft, name: "Renamed" } }],
    };
    fetch.mockResolvedValueOnce(Response.json(5));
    expect(await store.write(renamed)).toBe("saved");
    expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).toEqual({
      p_expected_revision: 4, p_bot: renamed.bots[0],
    });
    const again = {
      ...renamed,
      bots: [{ ...renamed.bots[0], draft: { ...renamed.bots[0].draft, name: "Renamed again" } }],
    };
    fetch.mockResolvedValueOnce(Response.json({ message: "Stale revision" }, { status: 409 }));
    expect(await store.write(again)).toBe("conflict");
    expect(JSON.parse(String(fetch.mock.calls[3][1]?.body)).p_expected_revision).toBe(5);
    fetch.mockResolvedValueOnce(unavailable());
    await expect(store.write(again)).rejects.toMatchObject({ message: "Unavailable" });
  });

  it("reads an unset workspace as null and surfaces server errors", async () => {
    const { client, fetch } = fakeServer();
    const store = createSupabaseWorkspaceStore(() => client, accountId);
    fetch.mockResolvedValueOnce(Response.json(null));
    expect(await store.read()).toBeNull();
    fetch.mockResolvedValueOnce(unavailable());
    await expect(store.read()).rejects.toMatchObject({ message: "Unavailable" });
  });
});

describe("account feed", () => {
  const recommended = {
    posts: [
      hydrated(post, { like_count: 1, repost_count: 1, reply_count: 1, viewer_repost_id: repostId }),
      hydrated({ ...post, id: separateId }, { liked: true, like_count: 1 }),
      { ...post, id: "invalid" },
    ],
    ids: [repostId],
  };

  it("keeps ranked pages stable and shares source interactions", async () => {
    const { client, fetch } = fakeServer();
    fetch.mockResolvedValueOnce(Response.json(recommended));
    const { result } = renderHook(() => useFeed(client, accountId));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(String(fetch.mock.calls[0][0])).toContain("feed_recommendations");
    expect(result.current.tab).toBe("recommended");
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId, separateId]);
    expect(result.current.posts[0]).toMatchObject({
      liked: false, likeCount: 1, reposted: true, repostCount: 1, replyCount: 1, viewerRepostId: repostId, comments: [],
    });
    expect(result.current.posts[1].liked).toBe(true);
    expect(result.current.hasMore).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);

    fetch.mockResolvedValueOnce(Response.json({ posts: [hydrated(repost, {
      like_count: 1, repost_count: 1, reply_count: 1, viewer_repost_id: repostId,
    })] }));
    await act(() => result.current.loadMore());
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body)).p_ids).toEqual([repostId]);
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId, separateId, repostId]);
    expect(result.current.hasMore).toBe(false);

    fetch.mockResolvedValueOnce(new Response(null, { status: 201 }));
    await act(() => result.current.like(postId));
    expect(result.current.posts.filter(({ id }) => id !== separateId).map(({ liked, likeCount }) => [liked, likeCount]))
      .toEqual([[true, 2], [true, 2]]);
    fetch.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await act(() => result.current.like(postId));
    expect(result.current.posts[0].liked).toBe(true);
    expect(result.current.error).toMatch(/update that like/);
    await act(() => result.current.like(postId));
    expect(result.current.posts[0].liked).toBe(false);

    fetch.mockResolvedValueOnce(Response.json([{ id: repostId }]));
    await act(() => result.current.repost(result.current.posts[0], "Tester"));
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId, separateId]);
    expect(result.current.posts[0]).toMatchObject({ repostCount: 0, reposted: false, viewerRepostId: null });
    fetch.mockResolvedValueOnce(Response.json(repost));
    await act(() => result.current.repost(result.current.posts[0], "Tester"));
    expect(result.current.posts[0]).toMatchObject({ reposted: true, viewerRepostId: repostId, repostCount: 1 });
    expect(result.current.latest.posts[0]).toMatchObject({ id: repostId, originalAuthorName: "Reader" });
    expect(result.current.tab).toBe("recommended");

    expect(fetch.mock.calls.some(([url]) => String(url).includes("feed_reply_page"))).toBe(false);
    fetch.mockResolvedValueOnce(Response.json({ replies: [{ ...reply, body: "Updated comment" }], has_more: true }));
    await act(() => result.current.openThread(postId));
    expect(String(fetch.mock.calls.at(-1)?.[0])).toContain("feed_reply_page");
    expect(result.current.threads[postId].comments.map(({ body }) => body)).toEqual(["Updated comment"]);
    const olderId = "00000000-0000-4000-8000-000000000021";
    const newReplyId = "00000000-0000-4000-8000-000000000022";
    fetch.mockResolvedValueOnce(Response.json({
      replies: [{ ...reply, id: olderId, body: "Older note", created_at: "2025-03-19T18:00:00Z" }],
      has_more: false,
    }));
    await act(() => result.current.loadOlderReplies(postId));
    expect(result.current.threads[postId].comments.map(({ id }) => id)).toEqual([olderId, commentId]);
    expect(result.current.threads[postId].hasOlder).toBe(false);

    fetch.mockResolvedValueOnce(Response.json({ ...reply, id: newReplyId, body: "New reply" }));
    await act(async () => expect(await result.current.comment(postId, "Tester", "New reply")).toBe(true));
    expect(result.current.posts[0].replyCount).toBe(2);
    expect(result.current.latest.posts[0].replyCount).toBe(2);
    expect(result.current.threads[postId].comments.at(-1)?.body).toBe("New reply");
    fetch.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(Response.json([{ id: commentId }]));
    await act(() => result.current.removeComment(postId, commentId));
    expect(result.current.threads[postId].comments.map(({ id }) => id)).toEqual([olderId, commentId, newReplyId]);
    expect(result.current.posts[0].replyCount).toBe(2);
    expect(result.current.error).toMatch(/delete that comment/);
    await act(() => result.current.removeComment(postId, commentId));
    expect(result.current.threads[postId].comments.map(({ id }) => id)).toEqual([olderId, newReplyId]);
    expect(result.current.posts[0].replyCount).toBe(1);

    fetch.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(Response.json([{ id: postId }]));
    await act(() => result.current.remove(postId));
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId, separateId]);
    expect(result.current.latest.posts.map(({ id }) => id)).toEqual([repostId]);
    expect(result.current.error).toMatch(/delete that post/);
    await act(() => result.current.remove(postId));
    expect(result.current.posts.map(({ id }) => id)).toEqual([separateId]);
    expect(result.current.latest.posts).toEqual([]);
  });

  it("continues past a deleted recommendation slice and keeps pages when the next request fails", async () => {
    const missing = Array.from({ length: 20 }, (_, index) => `10000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`);
    const { client, fetch } = fakeServer();
    fetch.mockResolvedValueOnce(Response.json({
      posts: [hydrated(post)],
      ids: [...missing, separateId],
    }));
    const { result } = renderHook(() => useFeed(client, accountId));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    fetch.mockResolvedValueOnce(Response.json({ posts: [] })).mockResolvedValueOnce(Response.json({ posts: [hydrated({ ...post, id: separateId })] }));
    await act(() => result.current.loadMore());
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId, separateId]);
    expect(result.current.hasMore).toBe(false);
    fetch.mockResolvedValueOnce(unavailable());
    await act(() => result.current.reload());
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId, separateId]);
    expect(result.current.pageError).toBe("load");
    expect(result.current.status).toBe("ready");

    fetch.mockResolvedValueOnce(Response.json({
      posts: [hydrated(post)], has_more: true, cursor: { created_at: createdAt, id: postId },
    }));
    act(() => result.current.selectTab("latest"));
    await waitFor(() => expect(result.current.latest.status).toBe("ready"));
    expect(result.current.recommended.posts).toHaveLength(2);
    fetch.mockResolvedValueOnce(unavailable());
    await act(() => result.current.loadMore());
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId]);
    expect(result.current.pageError).toBe("more");
    fetch.mockResolvedValueOnce(Response.json({
      posts: [hydrated(repost)], has_more: false, cursor: { created_at: createdAt, id: repostId },
    }));
    await act(() => result.current.retryPage());
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId, repostId]);
    expect(result.current.recommended.posts).toHaveLength(2);

    fetch.mockResolvedValueOnce(Response.json({ posts: [hydrated({ ...post, id: separateId })], ids: [] }));
    act(() => result.current.selectTab("recommended"));
    await act(() => result.current.reload());
    expect(result.current.posts.map(({ id }) => id)).toEqual([separateId]);
    expect(result.current.latest.posts.map(({ id }) => id)).toEqual([postId, repostId]);
  });

  it("keeps a page that arrives during a failed reaction and undoes an off-screen repost", async () => {
    const { client, fetch } = fakeServer();
    fetch.mockResolvedValueOnce(Response.json({
      posts: [hydrated(post, { viewer_repost_id: repostId, repost_count: 1 })],
      ids: [separateId],
    }));
    const { result } = renderHook(() => useFeed(client, accountId));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const likeRequest = deferred<Response>();
    fetch.mockImplementationOnce(() => likeRequest.promise);
    const liked = act(() => result.current.like(postId));
    fetch.mockResolvedValueOnce(Response.json({ posts: [hydrated({ ...post, id: separateId }, { liked: true })] }));
    await act(() => result.current.loadMore());
    likeRequest.resolve(unavailable());
    await liked;
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId, separateId]);
    expect(result.current.posts[0].liked).toBe(false);
    expect(result.current.posts[1].liked).toBe(true);
    expect(result.current.error).toMatch(/update that like/);

    const undoRequest = deferred<Response>();
    fetch.mockImplementationOnce(() => undoRequest.promise);
    const undone = act(() => result.current.repost(result.current.posts[0], "Tester"));
    undoRequest.resolve(unavailable());
    await undone;
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId, separateId]);
    expect(result.current.posts[0]).toMatchObject({ reposted: true, viewerRepostId: repostId, repostCount: 1 });
    expect(String(fetch.mock.calls.at(-1)?.[0])).toContain(repostId);
  });

  it("shares follow state across cached cards and ignores an older Following page after unfollowing", async () => {
    const { client, fetch } = fakeServer();
    const initial = hydrated(post, { lineage_id: postId });
    const related = hydrated({ ...post, id: separateId }, { lineage_id: postId });
    fetch.mockResolvedValueOnce(Response.json({ posts: [initial, related], ids: [] }));
    const { result } = renderHook(() => useFeed(client, accountId));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    fetch.mockResolvedValueOnce(unavailable());
    await act(() => result.current.toggleFollow(result.current.posts[0]));
    expect(result.current.posts.every((entry) => !entry.following)).toBe(true);
    expect(result.current.error).toMatch(/update that follow/);

    fetch.mockResolvedValueOnce(new Response(null, { status: 201 }));
    await act(() => result.current.toggleFollow(result.current.posts[0]));
    expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))).toEqual({ user_id: accountId, lineage_id: postId });
    expect(result.current.posts.every((entry) => entry.following)).toBe(true);

    const firstPage = { posts: [{ ...initial, viewer_following: true }], has_more: true, cursor: { created_at: createdAt, id: postId } };
    fetch.mockResolvedValueOnce(Response.json(firstPage));
    act(() => result.current.selectTab("following"));
    await waitFor(() => expect(result.current.following.status).toBe("ready"));
    const olderPage = deferred<Response>();
    fetch.mockReturnValueOnce(olderPage.promise);
    let loading: ReturnType<typeof result.current.loadMore>;
    act(() => { loading = result.current.loadMore(); });
    await waitFor(() => {
      expect(String(fetch.mock.calls.at(-1)?.[0])).toContain("/rpc/feed_following_page");
      expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body)))
        .toEqual({ p_before_created_at: createdAt, p_before_id: postId });
    });

    fetch.mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ posts: [], has_more: false }));
    await act(() => result.current.toggleFollow(result.current.posts[0]));
    await act(async () => {
      olderPage.resolve(Response.json({ posts: [{ ...related, viewer_following: true }], has_more: false }));
      await loading;
    });
    expect(result.current.following.posts).toEqual([]);
    expect(result.current.recommended.posts.every((entry) => !entry.following)).toBe(true);
  });

  it("recovers a failed load and opens Latest after publishing", async () => {
    const { client, fetch } = fakeServer();
    fetch.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(Response.json({ posts: [], ids: [] }));
    const { result } = renderHook(() => useFeed(client, accountId));
    await waitFor(() => expect(result.current.status).toBe("error"));
    await act(() => result.current.reload());
    expect(result.current.status).toBe("ready");
    expect(result.current.posts).toEqual([]);

    const created = { ...post, user_id: accountId, author_name: input.authorName, body: input.body };
    fetch.mockResolvedValueOnce(unavailable());
    await act(async () => expect(await result.current.publish(input)).toBe(false));
    expect(result.current.error).toMatch(/publish that post/);
    expect(result.current.tab).toBe("recommended");
    fetch.mockResolvedValueOnce(Response.json(created)).mockResolvedValueOnce(Response.json({
      posts: [hydrated(created)], has_more: false, cursor: { created_at: createdAt, id: postId },
    }));
    await act(async () => expect(await result.current.publish(input)).toBe(true));
    expect(String(fetch.mock.calls.at(-2)?.[0])).toContain("/rpc/publish_feed_bot");
    expect(JSON.parse(String(fetch.mock.calls.at(-2)?.[1]?.body))).toEqual({
      p_author_name: input.authorName, p_body: input.body, p_bot_id: input.botId, p_revision_number: input.revisionNumber,
    });
    expect(result.current.tab).toBe("latest");
    expect(result.current.posts[0].body).toBe(input.body);

    fetch.mockResolvedValueOnce(unavailable());
    await act(async () => expect(await result.current.comment(postId, "Tester", "Nice replay")).toBe(false));
    expect(result.current.error).toMatch(/publish that comment/);
    expect(result.current.posts).toHaveLength(1);
    fetch.mockResolvedValueOnce(unavailable());
    await act(() => result.current.repost(result.current.posts[0], "Tester"));
    expect(result.current.error).toMatch(/couldn’t repost/);
    expect(result.current.posts).toHaveLength(1);
  });

  it("checks malformed write results and missing deletes", async () => {
    const { client, fetch } = fakeServer();
    const api = createFeedClient(client);
    fetch.mockResolvedValueOnce(Response.json({ ...post, id: "invalid" }));
    await expect(api.create(input)).rejects.toThrow(/read the post/);
    fetch.mockResolvedValueOnce(Response.json({ ...reply, id: "invalid" }));
    await expect(api.comment(accountId, { postId, authorName: "Tester", body: "Nice replay" })).rejects.toThrow(/read the comment/);
    fetch.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([]));
    await expect(api.remove(postId)).rejects.toThrow(/delete that post/);
    await expect(api.removeComment(commentId)).rejects.toThrow(/delete that comment/);
  });

  it("propagates failures from paged feed reads", async () => {
    const { client, fetch } = fakeServer();
    const api = createFeedClient(client);
    fetch.mockResolvedValueOnce(unavailable());
    await expect(api.recommendations()).rejects.toMatchObject({ message: "Unavailable" });
    fetch.mockResolvedValueOnce(unavailable());
    await expect(api.timelinePage("latest", null)).rejects.toMatchObject({ message: "Unavailable" });
    fetch.mockResolvedValueOnce(unavailable());
    await expect(api.postsByIds([postId])).rejects.toMatchObject({ message: "Unavailable" });
    fetch.mockResolvedValueOnce(unavailable());
    await expect(api.replyPage(postId, null)).rejects.toMatchObject({ message: "Unavailable" });
  });

  it("skips account interactions while signed out and shares only saved strategies", async () => {
    const { result } = renderHook(() => useFeed(null, ""));
    await act(async () => {
      await result.current.reload();
      expect(await result.current.publish(input)).toBe(false);
      await result.current.like(postId);
      expect(await result.current.comment(postId, "Tester", "Hello")).toBe(false);
      await result.current.remove(postId);
      await result.current.removeComment(postId, commentId);
    });
    expect(result.current.posts).toEqual([]);
    expect(savedBotSnapshots([{ ...starter, id: "draft", revisions: [] }, starter])).toEqual([
      { id: starter.id, revisionNumber: 1, name: starterStrategy.name },
    ]);
  });
});

it("keeps demo replies local and allows deleting only the current user's reply", async () => {
  const { result } = renderHook(() => useDemoDiscussion(accountId, "Tester"));
  const original = result.current.post!;
  act(() => result.current.like());
  expect(result.current.post?.likeCount).toBe(original.likeCount + 1);
  act(() => result.current.like());
  expect(result.current.post?.liked).toBe(false);
  await act(async () => {
    expect(await result.current.comment(" ")).toBe(false);
    expect(await result.current.comment("x".repeat(301))).toBe(false);
    expect(await result.current.comment("  Great replay  ")).toBe(true);
  });
  const reply = result.current.post!.comments.at(-1)!;
  expect(reply).toMatchObject({ userId: accountId, authorName: "Tester", body: "Great replay" });
  act(() => result.current.removeComment(original.comments[0].id));
  expect(result.current.post?.comments).toHaveLength(original.comments.length + 1);
  act(() => result.current.removeComment(reply.id));
  expect(result.current.post?.comments).toEqual(original.comments);
});
