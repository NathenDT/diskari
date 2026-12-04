import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { feedSourceId, type FeedPost, type FeedPostInput } from "@diskari/core";
import type { Bot } from "./persistence";
import { createFeedClient, type FeedEntry, type FeedReturnSource } from "./supabase";

export function savedBotSnapshots(bots: Bot[]) {
  return bots.flatMap((bot) => {
    const revision = bot.revisions.at(-1);
    if (!revision) return [];
    const { strategy } = revision;
    return [{
      id: bot.id,
      name: strategy.name.trim() || "Untitled strategy",
      marketId: bot.suggestedMarketId,
      revisionNumber: revision.number,
      strategy,
    }];
  });
}

function blankEntry(post: FeedPost): FeedEntry {
  return { ...post, likeCount: 0, liked: false, repostCount: 0, reposted: false, comments: [] };
}

function withSource(posts: FeedEntry[], sourceId: string, update: (entry: FeedEntry) => FeedEntry) {
  return posts.map((entry) => feedSourceId(entry) === sourceId ? update(entry) : entry);
}

export function useFeed(client: SupabaseClient | null, accountId: string) {
  const api = useMemo(() => (client ? createFeedClient(client) : null), [client]);
  const [posts, setPosts] = useState<FeedEntry[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(new Set<string>());

  const reload = useCallback(async () => {
    if (!api) return;
    try {
      setPosts(await api.list(accountId));
      setStatus("ready");
      setError("");
    } catch {
      setStatus("error");
      setError("Diskari couldn’t load the feed.");
    }
  }, [accountId, api]);

  useEffect(() => {
    if (!api) return;
    void reload();
  }, [api, reload]);

  async function publish(input: FeedPostInput, returns?: FeedReturnSource) {
    if (!api || posting) return false;
    setPosting(true);
    setError("");
    try {
      const post = await api.create(accountId, input, returns);
      setPosts((current) => [blankEntry(post), ...current.filter((item) => item.id !== post.id)]);
      setStatus("ready");
      return true;
    } catch {
      setError("Diskari couldn’t publish that post.");
      return false;
    } finally {
      setPosting(false);
    }
  }

  async function remove(id: string) {
    if (!api) return;
    const previous = posts;
    setPosts(previous.filter((item) => item.id !== id && item.repostOf !== id));
    setError("");
    try {
      await api.remove(id);
    } catch {
      setPosts(previous);
      setError("Diskari couldn’t delete that post.");
    }
  }

  async function like(sourceId: string) {
    if (!api || busy.current.has(sourceId)) return;
    const current = posts.find((entry) => feedSourceId(entry) === sourceId);
    if (!current) return;
    const nextLiked = !current.liked;
    busy.current.add(sourceId);
    setPosts(withSource(posts, sourceId, (entry) => ({
      ...entry,
      liked: nextLiked,
      likeCount: Math.max(0, entry.likeCount + (nextLiked ? 1 : -1)),
    })));
    setError("");
    try {
      if (nextLiked) await api.like(accountId, sourceId);
      else await api.unlike(accountId, sourceId);
    } catch {
      setPosts(posts);
      setError("Diskari couldn’t update that like.");
    } finally {
      busy.current.delete(sourceId);
    }
  }

  async function comment(sourceId: string, authorName: string, body: string) {
    if (!api || busy.current.has(`comment:${sourceId}`)) return false;
    busy.current.add(`comment:${sourceId}`);
    setError("");
    try {
      const saved = await api.comment(accountId, { postId: sourceId, authorName, body });
      setPosts((current) => withSource(current, sourceId, (entry) => ({
        ...entry,
        comments: [...entry.comments.filter((item) => item.id !== saved.id), saved],
      })));
      return true;
    } catch {
      setError("Diskari couldn’t publish that comment.");
      return false;
    } finally {
      busy.current.delete(`comment:${sourceId}`);
    }
  }

  async function removeComment(sourceId: string, commentId: string) {
    if (!api) return;
    const previous = posts;
    setPosts(withSource(posts, sourceId, (entry) => ({
      ...entry,
      comments: entry.comments.filter((item) => item.id !== commentId),
    })));
    setError("");
    try {
      await api.removeComment(commentId);
    } catch {
      setPosts(previous);
      setError("Diskari couldn’t delete that comment.");
    }
  }

  async function repost(entry: FeedEntry, authorName: string) {
    const sourceId = feedSourceId(entry);
    const key = `repost:${sourceId}`;
    if (!api || busy.current.has(key)) return;
    busy.current.add(key);
    setError("");
    const previous = posts;
    try {
      if (entry.reposted) {
        const row = posts.find((item) => item.userId === accountId && item.repostOf === sourceId);
        if (!row) return;
        setPosts(withSource(posts.filter((item) => item.id !== row.id), sourceId, (item) => ({
          ...item,
          reposted: false,
          repostCount: Math.max(0, item.repostCount - 1),
        })));
        await api.remove(row.id);
      } else {
        const created = await api.repost(accountId, authorName, entry);
        const copy: FeedEntry = {
          ...blankEntry(created),
          likeCount: entry.likeCount,
          liked: entry.liked,
          repostCount: entry.repostCount + 1,
          reposted: true,
          comments: entry.comments,
        };
        setPosts((current) => [
          copy,
          ...withSource(current.filter((item) => item.id !== created.id), sourceId, (item) => ({
            ...item,
            reposted: true,
            repostCount: item.repostCount + 1,
          })),
        ]);
      }
    } catch {
      setPosts(previous);
      setError(entry.reposted ? "Diskari couldn’t undo that repost." : "Diskari couldn’t repost that.");
    } finally {
      busy.current.delete(key);
    }
  }

  return { posts, status, posting, error, publish, remove, like, comment, removeComment, repost, reload };
}
