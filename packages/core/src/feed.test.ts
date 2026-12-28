import { describe, expect, it } from "vitest";
import {
  authorNameFromEmail, builtInMarketsV1, describeFeedFollowUp, exampleFromPost, feedCommentInput, feedPost, feedPostInput,
  feedReplayInputs, feedSourceId, formatFeedTime, formatMoney, marketRange, runReplay, starterStrategy,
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

  it("reproduces the published comparison from its saved rules and built-in inputs", () => {
    const market = builtInMarketsV1[0];
    const inputs = { dataset: "sample-v1", marketId: market.id, ...marketRange(market), cash: 1_000_000, fee: 150 };
    const replay = feedReplayInputs.parse(inputs);
    const strategy = { ...starterStrategy, contracts: 5 };
    const followUp = { sourceCreator: "mara", originalStrategy: starterStrategy, replay };
    const published = feedPost.parse({ ...post, body: "", strategy, followUp, sourceAvailable: false, revisionNumber: 2 });
    const details = describeFeedFollowUp(published.followUp!, published.strategy);
    expect(details).toMatchObject({
      credit: "Based on Closing Bell by @mara",
      changes: [{ label: "Contracts per entry", before: "10", after: "5" }],
      evidence: { assumptions: "$100.00 starting cash per run · $0.015 fee per contract fill" },
    });
    expect(details.evidence?.tested).toContain(formatMoney(runReplay(strategy, market, replay).netPnl, true));
    expect(details.evidence?.original).toContain(formatMoney(runReplay(starterStrategy, market, replay).netPnl, true));
    expect(describeFeedFollowUp({ ...followUp, replay: undefined }, strategy).evidence).toBeUndefined();
    expect(feedReplayInputs.safeParse({ ...inputs, netPnl: 999 }).success).toBe(false);
    expect(feedReplayInputs.safeParse({ ...inputs, marketId: "imported-quotes" }).success).toBe(false);
    expect(feedReplayInputs.safeParse({ ...inputs, from: inputs.from + 1, to: inputs.from + 2 }).success).toBe(false);
  });
});
