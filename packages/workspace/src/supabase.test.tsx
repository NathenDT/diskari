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
const input = { authorName: "Tester", body: "Look at this replay", strategy: starterStrategy, marketId: starter.suggestedMarketId };
const unavailable = () => Response.json({ message: "Unavailable", code: "test" }, { status: 503 });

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
  it("shares source interactions across original posts and reposts", async () => {
    const { client, fetch } = fakeServer();
    fetch
      .mockResolvedValueOnce(Response.json([post, repost, { ...post, id: separateId }, { ...post, id: "invalid" }]))
      .mockResolvedValueOnce(Response.json([{ post_id: postId, user_id: otherId }, { post_id: separateId, user_id: accountId }]))
      .mockResolvedValueOnce(Response.json([reply, { ...reply, id: "invalid" }]))
      .mockResolvedValueOnce(Response.json([{ user_id: accountId, repost_of: postId }]));
    const { result } = renderHook(() => useFeed(client, accountId));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.posts.map(({ id }) => id)).toEqual([postId, repostId, separateId]);
    expect(result.current.posts[0]).toMatchObject({
      liked: false, likeCount: 1, reposted: true, repostCount: 1, comments: [{ id: commentId }],
    });
    expect(result.current.posts[1].comments).toEqual(result.current.posts[0].comments);
    expect(result.current.posts[2].liked).toBe(true);

    fetch.mockResolvedValueOnce(new Response(null, { status: 201 }));
    await act(() => result.current.like(postId));
    expect(result.current.posts.slice(0, 2).map(({ liked, likeCount }) => [liked, likeCount])).toEqual([[true, 2], [true, 2]]);
    fetch.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await act(() => result.current.like(postId));
    expect(result.current.posts[0].liked).toBe(true);
    expect(result.current.error).toMatch(/update that like/);
    await act(() => result.current.like(postId));
    expect(result.current.posts[0].liked).toBe(false);

    fetch.mockResolvedValueOnce(Response.json([{ id: repostId }])).mockResolvedValueOnce(Response.json(repost));
    await act(() => result.current.repost(result.current.posts[0], "Tester"));
    expect(result.current.posts.find(({ id }) => id === repostId)).toBeUndefined();
    expect(result.current.posts[0].repostCount).toBe(0);
    await act(() => result.current.repost(result.current.posts[0], "Tester"));
    expect(result.current.posts[0]).toMatchObject({ id: repostId, originalAuthorName: "Reader", reposted: true });

    fetch.mockResolvedValueOnce(Response.json({ ...reply, body: "Updated comment" }));
    await act(async () => expect(await result.current.comment(postId, "Tester", "Updated comment")).toBe(true));
    expect(result.current.posts.slice(0, 2).map(({ comments }) => comments.map(({ body }) => body)))
      .toEqual([["Updated comment"], ["Updated comment"]]);
    fetch.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(Response.json([{ id: commentId }]));
    await act(() => result.current.removeComment(postId, commentId));
    expect(result.current.posts[0].comments).toHaveLength(1);
    expect(result.current.error).toMatch(/delete that comment/);
    await act(() => result.current.removeComment(postId, commentId));
    expect(result.current.posts[0].comments).toEqual([]);

    fetch.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(Response.json([{ id: postId }]));
    await act(() => result.current.remove(postId));
    expect(result.current.posts.map(({ id }) => id)).toEqual([repostId, postId, separateId]);
    expect(result.current.error).toMatch(/delete that post/);
    await act(() => result.current.remove(postId));
    expect(result.current.posts.map(({ id }) => id)).toEqual([separateId]);
  });

  it("recovers a failed load and surfaces publish, comment, and repost failures", async () => {
    const { client, fetch } = fakeServer();
    fetch.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(Response.json([]));
    const { result } = renderHook(() => useFeed(client, accountId));
    await waitFor(() => expect(result.current.status).toBe("error"));
    await act(() => result.current.reload());
    expect(result.current.status).toBe("ready");
    expect(result.current.posts).toEqual([]);

    fetch.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(Response.json({
      ...post, user_id: accountId, author_name: input.authorName, body: input.body,
    }));
    await act(async () => expect(await result.current.publish(input)).toBe(false));
    expect(result.current.error).toMatch(/publish that post/);
    await act(async () => expect(await result.current.publish(input)).toBe(true));
    expect(result.current.posts[0].body).toBe(input.body);

    fetch.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(unavailable());
    await act(async () => expect(await result.current.comment(postId, "Tester", "Nice replay")).toBe(false));
    expect(result.current.error).toMatch(/publish that comment/);
    await act(() => result.current.repost(result.current.posts[0], "Tester"));
    expect(result.current.error).toMatch(/couldn’t repost/);
    expect(result.current.posts).toHaveLength(1);
  });

  it("checks malformed write results and missing deletes", async () => {
    const { client, fetch } = fakeServer();
    const api = createFeedClient(client);
    fetch.mockResolvedValueOnce(Response.json({ ...post, id: "invalid" }));
    await expect(api.create(accountId, input)).rejects.toThrow(/read the post/);
    fetch.mockResolvedValueOnce(Response.json({ ...reply, id: "invalid" }));
    await expect(api.comment(accountId, { postId, authorName: "Tester", body: "Nice replay" })).rejects.toThrow(/read the comment/);
    fetch.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([]));
    await expect(api.remove(postId)).rejects.toThrow(/delete that post/);
    await expect(api.removeComment(commentId)).rejects.toThrow(/delete that comment/);
  });

  it.each([0, 1, 2])("propagates failure from interaction query %#", async (index) => {
    const { client, fetch } = fakeServer();
    fetch.mockResolvedValueOnce(Response.json([post]));
    for (const query of [0, 1, 2]) {
      fetch.mockResolvedValueOnce(index === query ? unavailable() : Response.json([]));
    }
    await expect(createFeedClient(client).list(accountId)).rejects.toMatchObject({ message: "Unavailable" });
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
      { id: starter.id, marketId: starter.suggestedMarketId, revisionNumber: 1, name: starterStrategy.name, strategy: starterStrategy },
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
