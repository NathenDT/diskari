import { describe, expect, it } from "vitest";
import {
  authorNameFromEmail, exampleFromPost, feedCommentInput, feedPost, feedPostInput, feedSourceId, formatFeedTime, starterStrategy,
} from "./index";

const post = {
  id: "6c6b5a4e-1f0d-4c2a-9b8e-123456789abc",
  userId: "7d7c6b5f-2e1c-4d3b-8a9f-abcdefabcdef",
  authorName: "mara",
  body: "Watch the close.",
  marketId: "rate-decision",
  strategy: starterStrategy,
  createdAt: "2026-11-20T00:00:00.000Z",
};

describe("feed posts", () => {
  it("keeps a short name from the email and maps a post onto a forkable example", () => {
    expect(authorNameFromEmail("Mara.Macro@example.com")).toBe("Mara.Macro");
    expect(authorNameFromEmail(` ${"a".repeat(50)}@example.com`)).toHaveLength(40);
    expect(authorNameFromEmail("@missing")).toBe("member");
    const input = feedPostInput.parse({
      authorName: " mara ",
      body: "  Watch the close.  ",
      botId: "closing-bell",
      revisionNumber: 2,
    });
    expect(input).toEqual({ authorName: "mara", body: "Watch the close.", botId: "closing-bell", revisionNumber: 2 });
    expect(exampleFromPost(feedPost.parse(post))).toEqual({
      id: post.id,
      creator: "mara",
      category: "Feed",
      marketId: "rate-decision",
      strategy: starterStrategy,
      comments: [],
    });
    expect(formatFeedTime(post.createdAt, Date.parse("2026-11-20T00:05:00.000Z"))).toBe("5m");
    expect(formatFeedTime(post.createdAt, Date.parse("2026-11-29T00:00:00.000Z"))).toBe("Nov 20");
    const repostId = "8e8d7c6b-3f2e-4a1b-9c8d-abcdefabcdef";
    const target = { kind: "series", ticker: "KXBTC15M", title: "Bitcoin" };
    const repost = feedPost.parse({ ...post, id: repostId, repostOf: post.id, originalAuthorName: "lee", kalshiTarget: target });
    expect(feedSourceId(repost)).toBe(post.id);
    expect(exampleFromPost(repost)).toMatchObject({ id: post.id, creator: "lee", kalshiTarget: target });
    expect(feedPost.safeParse({ ...post, repostOf: post.id, originalAuthorName: null }).success).toBe(false);
    expect(feedCommentInput.safeParse({ postId: post.id, authorName: " mara ", body: "  Tight spread. " }).data)
      .toMatchObject({ authorName: "mara", body: "Tight spread." });
  });

  it("rejects an empty caption and a strategy that fails the shared rules", () => {
    expect(feedPostInput.safeParse({ authorName: "mara", body: " ", botId: "closing-bell", revisionNumber: 1 }).success).toBe(false);
    expect(feedPost.safeParse({ ...post, strategy: { ...starterStrategy, contracts: 0 } }).success).toBe(false);
  });
});
