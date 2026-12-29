import { z } from "zod";
import type { CommunityExample } from "./fixtures";
import { feedFollowUp, feedReplayInputs } from "./feed-comparison";
import { kalshiTarget } from "./kalshi-target";
import { strategySpec } from "./strategy";

export const feedBodyMax = 500;
export const feedCommentBodyMax = 300;
export const feedPageSize = 20;

export const paperReturnSnapshot = z.strictObject({
  revisionNumber: z.number().int().positive(),
  points: z.array(z.tuple([z.iso.datetime({ offset: true }), z.number().finite(), z.number().int().positive()])).min(1).max(32),
});

export type PaperReturnSnapshot = z.infer<typeof paperReturnSnapshot>;

const feedMessage = z.strictObject({
  authorName: z.string().trim().min(1).max(40),
  body: z.string().trim().min(1).max(feedBodyMax),
});

export const feedPostInput = feedMessage.extend({
  body: z.string().trim().max(feedBodyMax),
  botId: z.string().regex(/^[A-Za-z0-9-]{1,80}$/),
  revisionNumber: z.number().int().positive(),
  returns: z.strictObject({
    runId: z.uuid(),
    throughSequence: z.number().int().positive(),
  }).optional(),
  comparison: z.strictObject({
    sourceId: z.string().min(1).max(80),
    originalStrategy: strategySpec,
    testedStrategy: strategySpec,
    replay: feedReplayInputs.optional(),
  }).optional(),
}).refine((post) => post.body.length > 0 || post.comparison, { message: "Add a note to the post.", path: ["body"] });

export const feedPost = feedMessage.extend({
  body: z.string().trim().max(feedBodyMax),
  marketId: z.string().trim().min(1).max(80),
  strategy: strategySpec,
  revisionNumber: z.number().int().positive().nullish(),
  kalshiTarget: kalshiTarget.nullish(),
  sourcePostId: z.uuid().nullish(),
  sourceAvailable: z.boolean().optional(),
  lineageId: z.uuid().nullish(),
  publicPreview: z.boolean().optional(),
  followUp: feedFollowUp.nullish(),
  id: z.uuid(),
  userId: z.uuid(),
  createdAt: z.string().min(1),
  repostOf: z.uuid().nullable().default(null),
  paperReturn: paperReturnSnapshot.nullish(),
  originalAuthorName: z.string().trim().min(1).max(40).nullable().default(null),
}).superRefine((post, context) => {
  if ((post.repostOf === null) !== (post.originalAuthorName === null)) {
    context.addIssue({ code: "custom", message: "A repost needs the original author.", path: ["repostOf"] });
  }
  if (!post.body && !post.followUp) {
    context.addIssue({ code: "custom", message: "Add a note to the post.", path: ["body"] });
  }
});

export const feedCommentInput = z.strictObject({
  postId: z.uuid(),
  authorName: z.string().trim().min(1).max(40),
  body: z.string().trim().min(1).max(feedCommentBodyMax),
});

export const feedComment = feedCommentInput.extend({
  id: z.uuid(),
  userId: z.uuid(),
  createdAt: z.string().min(1),
});

export type FeedPostInput = z.infer<typeof feedPostInput>;
export type FeedPost = z.infer<typeof feedPost>;
export type FeedCommentInput = z.infer<typeof feedCommentInput>;
export type FeedComment = z.infer<typeof feedComment>;

export function parseFeedPostId(value: unknown) {
  return z.uuid().safeParse(value).data;
}

export const publicFeedPreview = z.strictObject({
  id: z.uuid(),
  authorName: z.string().trim().min(1).max(40),
  body: z.string().max(feedBodyMax),
  marketId: z.string().min(1).max(80),
  strategy: strategySpec,
  revisionNumber: z.number().int().positive().nullable(),
  kalshiTarget: kalshiTarget.nullable(),
  paperReturn: paperReturnSnapshot.nullable(),
  followUp: feedFollowUp.nullable(),
});
export type PublicFeedPreview = z.infer<typeof publicFeedPreview>;

export function sharedPostPath(postId: string) {
  return `/share/${postId}` as const;
}

export function sharedPostQuery(postId: string | undefined) {
  return postId ? `?sharedPost=${postId}` : "";
}

export function feedSourceId(post: { id: string; repostOf: string | null }) {
  return post.repostOf ?? post.id;
}

export function authorNameFromEmail(email: string) {
  const local = email.split("@")[0]?.trim().slice(0, 40) ?? "";
  return local || "member";
}

export function exampleFromPost(post: FeedPost): CommunityExample {
  return {
    id: feedSourceId(post),
    creator: post.originalAuthorName ?? post.authorName,
    category: "Feed",
    marketId: post.marketId,
    strategy: post.strategy,
    ...(post.kalshiTarget ? { kalshiTarget: post.kalshiTarget } : {}),
    comments: [],
  };
}

export function formatFeedTime(createdAt: string, now = Date.now()) {
  const time = Date.parse(createdAt);
  if (!Number.isFinite(time)) return "";
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const elapsed = now - time;
  if (elapsed < minute) return "now";
  if (elapsed < hour) return `${Math.floor(elapsed / minute)}m`;
  if (elapsed < day) return `${Math.floor(elapsed / hour)}h`;
  if (elapsed < 7 * day) return `${Math.floor(elapsed / day)}d`;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(time));
}
