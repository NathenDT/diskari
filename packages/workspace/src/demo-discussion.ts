import { useEffect, useState } from "react";
import { feedCommentBodyMax, starterStrategy, type FeedComment } from "@diskari/core";
import { localId } from "./persistence";
import type { FeedEntry } from "./supabase";

function createDiscussion(now: number): FeedEntry {
  const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const postId = "demo-spread-check";
  const replies = [
    { authorName: "mila.quotes", body: "How wide was the book on those last two entries? The midpoint can jump even when the ask barely moves.", minutes: 103 },
    { authorName: "devon.r", body: "I’d replay it with a 2¢ spread limit and leave the rest alone. Easier to tell what actually made a difference.", minutes: 87 },
    { authorName: "jordan.lee", body: "Good call. The first entry was fine at 1¢. The last one was at 4¢, which probably explains why it looked better on the chart.", minutes: 74 },
    { authorName: "nora.replays", body: "Can you share how many fills each version gets? I’d want to see whether the filter only removes that one trade.", minutes: 51 },
    { authorName: "mila.quotes", body: "Same. I’d also include one quiet session. This particular replay had a lot of movement near the close.", minutes: 28 },
  ];

  return {
    id: postId,
    userId: "demo-jordan.lee",
    authorName: "jordan.lee",
    body: "The last two fills looked better on the midpoint chart than they did in replay. Would you add a spread limit first, or make the entry window shorter?",
    marketId: "rate-decision",
    strategy: { ...starterStrategy, name: "Last Hour Momentum" },
    createdAt: minutesAgo(120),
    repostOf: null,
    originalAuthorName: null,
    likeCount: 12,
    liked: false,
    repostCount: 0,
    reposted: false,
    replyCount: replies.length,
    viewerRepostId: null,
    following: false,
    comments: replies.map(({ authorName, body, minutes }, index) => ({
      id: `demo-reply-${index}`,
      userId: `demo-${authorName}`,
      postId,
      authorName,
      body,
      createdAt: minutesAgo(minutes),
    })),
  };
}

export function useDemoDiscussion(accountId: string, authorName: string) {
  const [post, setPost] = useState<FeedEntry | null>(null);

  useEffect(() => {
    setPost(createDiscussion(Date.now()));
  }, []);

  function like() {
    setPost((current) => current && ({
      ...current,
      liked: !current.liked,
      likeCount: current.likeCount + (current.liked ? -1 : 1),
    }));
  }

  async function comment(text: string) {
    const body = text.trim();
    if (!post || !body || body.length > feedCommentBodyMax) return false;
    const reply: FeedComment = {
      id: localId(),
      postId: post.id,
      userId: accountId,
      authorName,
      body,
      createdAt: new Date().toISOString(),
    };
    setPost((current) => current && ({ ...current, replyCount: current.replyCount + 1, comments: [...current.comments, reply] }));
    return true;
  }

  function removeComment(id: string) {
    setPost((current) => {
      if (!current) return current;
      const comments = current.comments.filter((reply) => reply.id !== id || reply.userId !== accountId);
      return { ...current, comments, replyCount: comments.length };
    });
  }

  return { post, like, comment, removeComment };
}
