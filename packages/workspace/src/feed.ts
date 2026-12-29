import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { feedPageSize, feedSourceId, type FeedComment, type FeedPost, type FeedPostInput } from "@diskari/core";
import type { Bot } from "./persistence";
import { createFeedClient, type FeedEntry, type FeedPageCursor } from "./supabase";

export const feedTabs = ["recommended", "latest", "following"] as const;
export type FeedTab = typeof feedTabs[number];
export const feedTabLabels: Record<FeedTab, string> = {
  recommended: "Recommended",
  latest: "Latest",
  following: "Following",
};
export type FeedPageError = "load" | "more" | null;

export type FeedTabState = {
  posts: FeedEntry[];
  status: "idle" | "loading" | "ready" | "error";
  loadingMore: boolean;
  refreshing: boolean;
  pageError: FeedPageError;
  hasMore: boolean;
};

export type FeedThread = {
  comments: FeedComment[];
  hasOlder: boolean;
  status: "loading" | "ready" | "error";
  loadingOlder: boolean;
  olderError: boolean;
};

type TabCache = FeedTabState & {
  cursor: FeedPageCursor | null;
  remainingIds: string[];
};

type FeedModel = {
  tab: FeedTab;
  tabs: Record<FeedTab, TabCache>;
  threads: Record<string, FeedThread>;
  posting: boolean;
  error: string;
  focused: FeedEntry | null;
  focusStatus: "loading" | "ready" | "error";
};

type RemovedRow = { tab: FeedTab | "focused"; index: number; entry: FeedEntry };

const feedLoadError = "Diskari couldn’t load the feed.";

function withoutLoadError(error: string) {
  return error === feedLoadError ? "" : error;
}

export function savedBotSnapshots(bots: Bot[]) {
  return bots.flatMap((bot) => {
    const revision = bot.revisions.at(-1);
    if (!revision) return [];
    const { strategy } = revision;
    return [{
      id: bot.id,
      name: strategy.name.trim() || "Untitled strategy",
      revisionNumber: revision.number,
    }];
  });
}

function blankEntry(post: FeedPost): FeedEntry {
  return {
    ...post,
    likeCount: 0,
    liked: false,
    repostCount: 0,
    reposted: false,
    replyCount: 0,
    viewerRepostId: null,
    following: false,
    comments: [],
  };
}

function emptyTab(status: FeedTabState["status"] = "idle"): TabCache {
  return {
    posts: [],
    status,
    loadingMore: false,
    refreshing: false,
    pageError: null,
    hasMore: false,
    cursor: null,
    remainingIds: [],
  };
}

function emptyThread(): FeedThread {
  return { comments: [], hasOlder: false, status: "loading", loadingOlder: false, olderError: false };
}

function publicTab(cache: TabCache): FeedTabState {
  return {
    posts: cache.posts,
    status: cache.status,
    loadingMore: cache.loadingMore,
    refreshing: cache.refreshing,
    pageError: cache.pageError,
    hasMore: cache.hasMore,
  };
}

function findEntry(model: FeedModel, matches: (entry: FeedEntry) => boolean) {
  if (model.focused && matches(model.focused)) return model.focused;
  for (const tab of feedTabs) {
    const found = model.tabs[tab].posts.find(matches);
    if (found) return found;
  }
  return undefined;
}

function mapPosts(posts: FeedEntry[], update: (entry: FeedEntry) => FeedEntry, include: (entry: FeedEntry) => boolean) {
  let changed = false;
  const next = posts.map((entry) => {
    if (!include(entry)) return entry;
    const updated = update(entry);
    if (updated !== entry) changed = true;
    return updated;
  });
  return changed ? next : posts;
}

function mapTabs(model: FeedModel, include: (entry: FeedEntry) => boolean, update: (entry: FeedEntry) => FeedEntry) {
  const focused = model.focused && include(model.focused) ? update(model.focused) : model.focused;
  let changed = focused !== model.focused;
  const nextTabs = { ...model.tabs };
  for (const tab of feedTabs) {
    const posts = mapPosts(model.tabs[tab].posts, update, include);
    if (posts !== model.tabs[tab].posts) {
      changed = true;
      nextTabs[tab] = { ...model.tabs[tab], posts };
    }
  }
  return changed ? { ...model, tabs: nextTabs, focused } : model;
}

function takeMatching(model: FeedModel, predicate: (entry: FeedEntry) => boolean) {
  const rows: RemovedRow[] = [];
  let next = model;
  if (model.focused && predicate(model.focused)) {
    rows.push({ tab: "focused", index: 0, entry: model.focused });
    next = { ...model, focused: null };
  }
  for (const tab of feedTabs) {
    const posts: FeedEntry[] = [];
    next.tabs[tab].posts.forEach((entry, index) => {
      if (predicate(entry)) rows.push({ tab, index, entry });
      else posts.push(entry);
    });
    if (posts.length !== next.tabs[tab].posts.length) {
      next = { ...next, tabs: { ...next.tabs, [tab]: { ...next.tabs[tab], posts } } };
    }
  }
  return { model: next, rows };
}

function restoreRows(model: FeedModel, rows: RemovedRow[]) {
  let next = model;
  const focused = rows.find(({ tab }) => tab === "focused");
  if (!model.focused && focused) next = { ...model, focused: focused.entry };
  for (const tab of feedTabs) {
    const tabRows = rows.filter((row) => row.tab === tab).sort((left, right) => left.index - right.index);
    if (!tabRows.length) continue;
    const posts = next.tabs[tab].posts.slice();
    for (const row of tabRows) {
      if (posts.some((entry) => entry.id === row.entry.id)) continue;
      posts.splice(Math.min(row.index, posts.length), 0, row.entry);
    }
    next = { ...next, tabs: { ...next.tabs, [tab]: { ...next.tabs[tab], posts } } };
  }
  return next;
}

function appendUnique(existing: FeedEntry[], incoming: FeedEntry[]) {
  const seen = new Set(existing.map((entry) => entry.id));
  const added = incoming.filter((entry) => {
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
  return added.length ? [...existing, ...added] : existing;
}

function withComment(comments: FeedComment[], comment: FeedComment) {
  if (comments.some((item) => item.id === comment.id)) return comments;
  return [...comments, comment].sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
}

export function useFeed(client: SupabaseClient | null, accountId: string, requestedPost?: string) {
  const api = useMemo(() => (client ? createFeedClient(client) : null), [client]);
  const apiRef = useRef(api);
  apiRef.current = api;
  const [model, setModel] = useState<FeedModel>({
    tab: "recommended",
    tabs: { recommended: emptyTab("loading"), latest: emptyTab(), following: emptyTab() },
    threads: {},
    posting: false,
    error: "",
    focused: null,
    focusStatus: "loading",
  });
  const modelRef = useRef(model);
  const generation = useRef<Record<FeedTab, number>>({ recommended: 0, latest: 0, following: 0 });
  const threadToken = useRef<Record<string, number>>({});
  const busy = useRef(new Set<string>());
  const [changingFollows, setChangingFollows] = useState<ReadonlySet<string>>(() => new Set());

  function update(recipe: (current: FeedModel) => FeedModel) {
    const next = recipe(modelRef.current);
    modelRef.current = next;
    setModel(next);
  }

  const loadFirst = useCallback(async (tab: FeedTab, replace: boolean) => {
    const feed = apiRef.current;
    if (!feed) return;
    const token = replace ? ++generation.current[tab] : generation.current[tab];
    update((current) => {
      const cache = current.tabs[tab];
      const pending = cache.posts.length === 0;
      return {
        ...current,
        tabs: {
          ...current.tabs,
          [tab]: {
            ...cache,
            status: pending ? "loading" : cache.status === "idle" ? "loading" : cache.status,
            refreshing: !pending,
            pageError: null,
            loadingMore: false,
          },
        },
      };
    });
    try {
      if (tab !== "recommended") {
        const page = await feed.timelinePage(tab, null);
        if (generation.current[tab] !== token) return;
        update((current) => ({
          ...current,
          error: withoutLoadError(current.error),
          tabs: {
            ...current.tabs,
            [tab]: {
              ...current.tabs[tab],
              posts: page.posts,
              cursor: page.cursor,
              hasMore: page.hasMore,
              status: "ready",
              refreshing: false,
              loadingMore: false,
              pageError: null,
            },
          },
        }));
        return;
      }
      const page = await feed.recommendations();
      if (generation.current.recommended !== token) return;
      const seen = new Set(page.posts.map((post) => post.id));
      update((current) => ({
        ...current,
        error: withoutLoadError(current.error),
        tabs: {
          ...current.tabs,
          recommended: {
            ...current.tabs.recommended,
            posts: page.posts,
            remainingIds: page.ids.filter((id) => !seen.has(id)),
            hasMore: page.ids.some((id) => !seen.has(id)),
            cursor: null,
            status: "ready",
            refreshing: false,
            loadingMore: false,
            pageError: null,
          },
        },
      }));
    } catch {
      if (generation.current[tab] !== token) return;
      update((current) => {
        const cache = current.tabs[tab];
        const failed = cache.posts.length === 0;
        return {
          ...current,
          error: feedLoadError,
          tabs: {
            ...current.tabs,
            [tab]: {
              ...cache,
              status: failed ? "error" : cache.status === "loading" ? "ready" : cache.status,
              refreshing: false,
              loadingMore: false,
              pageError: failed ? null : "load",
            },
          },
        };
      });
    }
  }, []);

  useEffect(() => {
    if (!api) return;
    const token = generation.current.recommended;
    void loadFirst("recommended", false);
    return () => {
      if (generation.current.recommended === token) generation.current.recommended += 1;
    };
  }, [api, loadFirst]);

  const appendRecommended = useCallback(async (token: number) => {
    const feed = apiRef.current;
    if (!feed) return;
    let remaining = modelRef.current.tabs.recommended.remainingIds;
    const collected: FeedEntry[] = [];
    while (remaining.length > 0 && collected.length === 0) {
      if (generation.current.recommended !== token) return;
      const slice = remaining.slice(0, feedPageSize);
      const posts = await feed.postsByIds(slice);
      if (generation.current.recommended !== token) return;
      remaining = remaining.slice(slice.length);
      collected.push(...posts);
    }
    if (generation.current.recommended !== token) return;
    const nextRemaining = remaining;
    update((current) => ({
      ...current,
      error: withoutLoadError(current.error),
      tabs: {
        ...current.tabs,
        recommended: {
          ...current.tabs.recommended,
          posts: appendUnique(current.tabs.recommended.posts, collected),
          remainingIds: nextRemaining,
          hasMore: nextRemaining.length > 0,
          loadingMore: false,
          pageError: null,
        },
      },
    }));
  }, []);

  const appendTimeline = useCallback(async (tab: "latest" | "following", token: number) => {
    const feed = apiRef.current;
    if (!feed) return;
    const page = await feed.timelinePage(tab, modelRef.current.tabs[tab].cursor);
    if (generation.current[tab] !== token) return;
    update((current) => ({
      ...current,
      error: withoutLoadError(current.error),
      tabs: {
        ...current.tabs,
        [tab]: {
          ...current.tabs[tab],
          posts: appendUnique(current.tabs[tab].posts, page.posts),
          cursor: page.cursor ?? current.tabs[tab].cursor,
          hasMore: page.hasMore,
          loadingMore: false,
          pageError: null,
        },
      },
    }));
  }, []);

  const fetchMore = useCallback(async (manual: boolean) => {
    const tab = modelRef.current.tab;
    const cache = modelRef.current.tabs[tab];
    if (!apiRef.current || cache.loadingMore || cache.refreshing || !cache.hasMore || cache.status !== "ready") return;
    if (!manual && cache.pageError === "more") return;
    const token = generation.current[tab];
    update((current) => ({
      ...current,
      tabs: { ...current.tabs, [tab]: { ...current.tabs[tab], loadingMore: true, pageError: null } },
    }));
    try {
      if (tab === "recommended") await appendRecommended(token);
      else await appendTimeline(tab, token);
    } catch {
      if (generation.current[tab] !== token) return;
      update((current) => ({
        ...current,
        error: feedLoadError,
        tabs: { ...current.tabs, [tab]: { ...current.tabs[tab], loadingMore: false, pageError: "more" } },
      }));
    }
  }, [appendTimeline, appendRecommended]);

  const reload = useCallback(() => {
    const tab = modelRef.current.tab;
    if (!apiRef.current || modelRef.current.tabs[tab].refreshing) return;
    return loadFirst(tab, true);
  }, [loadFirst]);

  const selectTab = useCallback((tab: FeedTab) => {
    const changed = modelRef.current.tab !== tab;
    update((current) => current.tab === tab ? current : { ...current, tab });
    if (changed && tab === "following") void loadFirst(tab, true);
    else if (modelRef.current.tabs[tab].status === "idle") void loadFirst(tab, false);
  }, [loadFirst]);

  async function toggleFollow(entry: FeedEntry) {
    const feed = apiRef.current;
    const { lineageId } = entry;
    if (!feed || !accountId || !lineageId) return;
    const key = `follow:${lineageId}`;
    if (busy.current.has(key)) return;
    const following = !entry.following;
    busy.current.add(key);
    setChangingFollows((current) => new Set(current).add(lineageId));
    update((current) => ({ ...current, error: "" }));
    try {
      await feed.setFollowing(accountId, lineageId, following);
      update((current) => {
        const next = mapTabs(current, (post) => post.lineageId === lineageId, (post) => ({ ...post, following }));
        if (following) return next;
        const cache = next.tabs.following;
        return { ...next, tabs: { ...next.tabs, following: {
          ...cache, posts: cache.posts.filter((post) => post.lineageId !== lineageId),
        } } };
      });
      if (modelRef.current.tabs.following.status !== "idle") void loadFirst("following", true);
    } catch {
      update((current) => ({ ...current, error: "Diskari couldn’t update that follow." }));
    } finally {
      busy.current.delete(key);
      setChangingFollows((current) => {
        const next = new Set(current);
        next.delete(lineageId);
        return next;
      });
    }
  }

  async function publish(input: FeedPostInput) {
    const feed = apiRef.current;
    if (!feed || modelRef.current.posting) return false;
    update((current) => ({ ...current, posting: true, error: "" }));
    try {
      const post = await feed.create(input);
      const entry = blankEntry(post);
      const token = ++generation.current.latest;
      update((current) => ({
        ...current,
        tab: "latest",
        tabs: {
          ...current.tabs,
          latest: {
            ...current.tabs.latest,
            posts: [entry, ...current.tabs.latest.posts.filter((item) => item.id !== entry.id)],
            status: "ready",
            refreshing: true,
            pageError: null,
            loadingMore: false,
          },
        },
      }));
      try {
        const page = await feed.timelinePage("latest", null);
        if (generation.current.latest !== token) return true;
        update((current) => ({
          ...current,
          tab: "latest",
          tabs: {
            ...current.tabs,
            latest: {
              ...current.tabs.latest,
              posts: page.posts.some((item) => item.id === entry.id) ? page.posts : [entry, ...page.posts],
              cursor: page.cursor,
              hasMore: page.hasMore,
              status: "ready",
              refreshing: false,
              loadingMore: false,
              pageError: null,
            },
          },
        }));
      } catch {
        if (generation.current.latest !== token) return true;
        update((current) => {
          const cache = current.tabs.latest;
          const failed = cache.posts.length === 0;
          return {
            ...current,
            tabs: {
              ...current.tabs,
              latest: {
                ...cache,
                status: failed ? "error" : "ready",
                refreshing: false,
                pageError: failed ? null : "load",
              },
            },
          };
        });
      }
      return true;
    } catch (cause) {
      const message = input.comparison && cause instanceof Error ? cause.message : "Diskari couldn’t publish that post.";
      update((current) => ({ ...current, error: message }));
      return false;
    } finally {
      update((current) => ({ ...current, posting: false }));
    }
  }

  async function setPublicPreview(id: string, enabled: boolean) {
    const feed = apiRef.current;
    const key = `public-preview:${id}`;
    if (!feed || busy.current.has(key)) return false;
    busy.current.add(key);
    try {
      await feed.setPublicPreview(id, enabled);
      update((current) => mapTabs(current, (entry) => feedSourceId(entry) === id,
        (entry) => ({ ...entry, publicPreview: enabled })));
      return true;
    } catch {
      return false;
    } finally {
      busy.current.delete(key);
    }
  }

  async function remove(id: string) {
    const feed = apiRef.current;
    if (!feed) return;
    const target = findEntry(modelRef.current, (entry) => entry.id === id);
    const sourceId = target?.repostOf ?? null;
    const removed = takeMatching(modelRef.current, (entry) => entry.id === id || entry.repostOf === id).rows;
    const touched = new Set<string>();
    update((current) => {
      const without = takeMatching(current, (entry) => entry.id === id || entry.repostOf === id).model;
      const next = sourceId ? mapTabs(without, (entry) => feedSourceId(entry) === sourceId, (entry) => {
        if (entry.viewerRepostId !== id) return entry;
        touched.add(entry.id);
        return { ...entry, reposted: false, viewerRepostId: null, repostCount: Math.max(0, entry.repostCount - 1) };
      }) : without;
      return { ...next, error: "" };
    });
    try {
      await feed.remove(id);
      update((current) => mapTabs(takeMatching(current, (entry) => entry.id === id || entry.repostOf === id).model,
        (entry) => entry.sourcePostId === id && entry.sourceAvailable === true,
        (entry) => ({ ...entry, sourceAvailable: false })));
      if (!sourceId && modelRef.current.tabs.following.status !== "idle") void loadFirst("following", true);
    } catch {
      update((current) => ({
        ...mapTabs(restoreRows(current, removed), (entry) => touched.has(entry.id), (entry) => entry.viewerRepostId === null ? {
          ...entry,
          reposted: true,
          viewerRepostId: id,
          repostCount: entry.repostCount + 1,
        } : entry),
        error: "Diskari couldn’t delete that post.",
      }));
    }
  }

  async function like(sourceId: string) {
    const feed = apiRef.current;
    if (!feed || busy.current.has(sourceId)) return;
    const current = findEntry(modelRef.current, (entry) => feedSourceId(entry) === sourceId);
    if (!current) return;
    const nextLiked = !current.liked;
    const touched = new Set<string>();
    busy.current.add(sourceId);
    update((currentModel) => mapTabs({ ...currentModel, error: "" }, (entry) => feedSourceId(entry) === sourceId, (entry) => {
      touched.add(entry.id);
      return { ...entry, liked: nextLiked, likeCount: Math.max(0, entry.likeCount + (nextLiked ? 1 : -1)) };
    }));
    try {
      if (nextLiked) await feed.like(accountId, sourceId);
      else await feed.unlike(accountId, sourceId);
    } catch {
      update((currentModel) => ({
        ...mapTabs(currentModel, (entry) => touched.has(entry.id) && entry.liked === nextLiked, (entry) => ({
          ...entry,
          liked: !nextLiked,
          likeCount: Math.max(0, entry.likeCount + (nextLiked ? -1 : 1)),
        })),
        error: "Diskari couldn’t update that like.",
      }));
    } finally {
      busy.current.delete(sourceId);
    }
  }

  async function comment(sourceId: string, authorName: string, body: string) {
    const feed = apiRef.current;
    const key = `comment:${sourceId}`;
    if (!feed || busy.current.has(key)) return false;
    busy.current.add(key);
    update((current) => ({ ...current, error: "" }));
    try {
      const saved = await feed.comment(accountId, { postId: sourceId, authorName, body });
      update((current) => {
        const patched = mapTabs(current, (entry) => feedSourceId(entry) === sourceId, (entry) => ({
          ...entry,
          replyCount: entry.replyCount + 1,
        }));
        const thread = patched.threads[sourceId];
        if (!thread || thread.status !== "ready") return patched;
        return {
          ...patched,
          threads: { ...patched.threads, [sourceId]: { ...thread, comments: withComment(thread.comments, saved) } },
        };
      });
      return true;
    } catch {
      update((current) => ({ ...current, error: "Diskari couldn’t publish that comment." }));
      return false;
    } finally {
      busy.current.delete(key);
    }
  }

  async function removeComment(sourceId: string, commentId: string) {
    const feed = apiRef.current;
    if (!feed) return;
    const existing = modelRef.current.threads[sourceId]?.comments.find((item) => item.id === commentId);
    const touched = new Set<string>();
    update((current) => {
      const patched = mapTabs({ ...current, error: "" }, (entry) => feedSourceId(entry) === sourceId, (entry) => {
        touched.add(entry.id);
        return { ...entry, replyCount: Math.max(0, entry.replyCount - 1) };
      });
      const thread = patched.threads[sourceId];
      if (!thread) return patched;
      return {
        ...patched,
        threads: {
          ...patched.threads,
          [sourceId]: { ...thread, comments: thread.comments.filter((item) => item.id !== commentId) },
        },
      };
    });
    try {
      await feed.removeComment(commentId);
    } catch {
      update((current) => {
        const restored = mapTabs(current, (entry) => touched.has(entry.id), (entry) => ({
          ...entry,
          replyCount: entry.replyCount + 1,
        }));
        const thread = restored.threads[sourceId];
        return {
          ...restored,
          error: "Diskari couldn’t delete that comment.",
          threads: thread && existing ? {
            ...restored.threads,
            [sourceId]: { ...thread, comments: withComment(thread.comments, existing) },
          } : restored.threads,
        };
      });
    }
  }

  async function repost(entry: FeedEntry, authorName: string) {
    const feed = apiRef.current;
    const sourceId = feedSourceId(entry);
    const key = `repost:${sourceId}`;
    if (!feed || busy.current.has(key)) return;
    busy.current.add(key);
    update((current) => ({ ...current, error: "" }));
    if (entry.reposted) {
      const repostId = entry.viewerRepostId;
      if (!repostId) {
        busy.current.delete(key);
        return;
      }
      const removed = takeMatching(modelRef.current, (item) => item.id === repostId).rows;
      const touched = new Set<string>();
      update((current) => {
        const without = takeMatching(current, (item) => item.id === repostId).model;
        return mapTabs(without, (item) => feedSourceId(item) === sourceId, (item) => {
          touched.add(item.id);
          return { ...item, reposted: false, viewerRepostId: null, repostCount: Math.max(0, item.repostCount - 1) };
        });
      });
      try {
        await feed.remove(repostId);
      } catch {
        update((current) => ({
          ...mapTabs(restoreRows(current, removed), (item) => touched.has(item.id) && item.viewerRepostId === null, (item) => ({
            ...item,
            reposted: true,
            viewerRepostId: repostId,
            repostCount: item.repostCount + 1,
          })),
          error: "Diskari couldn’t undo that repost.",
        }));
      } finally {
        busy.current.delete(key);
      }
      return;
    }
    try {
      const created = await feed.repost(accountId, authorName, entry);
      const copy: FeedEntry = {
        ...blankEntry(created),
        likeCount: entry.likeCount,
        liked: entry.liked,
        repostCount: entry.repostCount + 1,
        reposted: true,
        viewerRepostId: created.id,
        replyCount: entry.replyCount,
        following: entry.following,
      };
      update((current) => {
        const patched = mapTabs(current, (item) => feedSourceId(item) === sourceId, (item) => ({
          ...item,
          reposted: true,
          viewerRepostId: created.id,
          repostCount: item.repostCount + 1,
        }));
        const latest = patched.tabs.latest;
        if (latest.posts.some((item) => item.id === created.id)) return patched;
        return { ...patched, tabs: { ...patched.tabs, latest: { ...latest, posts: [copy, ...latest.posts] } } };
      });
    } catch {
      update((current) => ({ ...current, error: "Diskari couldn’t repost that." }));
    } finally {
      busy.current.delete(key);
    }
  }

  const openThread = useCallback(async (sourceId: string) => {
    const feed = apiRef.current;
    if (!feed) return;
    const existing = modelRef.current.threads[sourceId];
    if (existing?.status === "loading" || existing?.status === "ready") return;
    const token = (threadToken.current[sourceId] ?? 0) + 1;
    threadToken.current[sourceId] = token;
    update((current) => ({
      ...current,
      threads: { ...current.threads, [sourceId]: emptyThread() },
    }));
    try {
      const page = await feed.replyPage(sourceId, null);
      if (threadToken.current[sourceId] !== token) return;
      update((current) => ({
        ...current,
        threads: {
          ...current.threads,
          [sourceId]: { comments: page.comments, hasOlder: page.hasMore, status: "ready", loadingOlder: false, olderError: false },
        },
      }));
    } catch {
      if (threadToken.current[sourceId] !== token) return;
      update((current) => ({
        ...current,
        threads: {
          ...current.threads,
          [sourceId]: { ...(current.threads[sourceId] ?? emptyThread()), status: "error", loadingOlder: false },
        },
      }));
    }
  }, []);

  const focusToken = useRef(0);
  const loadFocused = useCallback(async () => {
    if (!api || !requestedPost) return;
    const token = ++focusToken.current;
    update((current) => ({ ...current, focused: null, focusStatus: "loading" }));
    try {
      const [post] = await api.postsByIds([requestedPost]);
      if (focusToken.current !== token) return;
      update((current) => ({ ...current, focused: post ?? null, focusStatus: "ready" }));
      if (post) void openThread(feedSourceId(post));
    } catch {
      if (focusToken.current !== token) return;
      update((current) => ({ ...current, focusStatus: "error" }));
    }
  }, [api, requestedPost, openThread]);

  useEffect(() => {
    void loadFocused();
    return () => { focusToken.current += 1; };
  }, [loadFocused]);

  const loadOlderReplies = useCallback(async (sourceId: string) => {
    const feed = apiRef.current;
    const thread = modelRef.current.threads[sourceId];
    const oldest = thread?.comments[0];
    if (!feed || !thread || thread.status !== "ready" || !thread.hasOlder || thread.loadingOlder || !oldest) return;
    update((current) => ({
      ...current,
      threads: {
        ...current.threads,
        [sourceId]: { ...current.threads[sourceId], loadingOlder: true, olderError: false },
      },
    }));
    try {
      const page = await feed.replyPage(sourceId, { createdAt: oldest.createdAt, id: oldest.id });
      update((current) => {
        const currentThread = current.threads[sourceId];
        if (!currentThread) return current;
        const seen = new Set(currentThread.comments.map((item) => item.id));
        return {
          ...current,
          threads: {
            ...current.threads,
            [sourceId]: {
              ...currentThread,
              comments: [...page.comments.filter((item) => !seen.has(item.id)), ...currentThread.comments],
              hasOlder: page.hasMore,
              loadingOlder: false,
              olderError: false,
            },
          },
        };
      });
    } catch {
      update((current) => {
        const currentThread = current.threads[sourceId];
        if (!currentThread) return current;
        return {
          ...current,
          threads: { ...current.threads, [sourceId]: { ...currentThread, loadingOlder: false, olderError: true } },
        };
      });
    }
  }, []);

  const active = model.tabs[model.tab];
  return {
    tab: model.tab,
    posts: active.posts,
    status: (active.status === "idle" ? "loading" : active.status) as "loading" | "ready" | "error",
    loadingMore: active.loadingMore,
    refreshing: active.refreshing,
    pageError: active.pageError,
    hasMore: active.hasMore,
    recommended: publicTab(model.tabs.recommended),
    latest: publicTab(model.tabs.latest),
    following: publicTab(model.tabs.following),
    threads: model.threads,
    posting: model.posting,
    error: model.error,
    focused: model.focused,
    focusStatus: model.focusStatus,
    loadFocused,
    publish,
    remove,
    setPublicPreview,
    like,
    comment,
    removeComment,
    repost,
    toggleFollow,
    changingFollows,
    findPost: (id: string | null) => active.posts.find((entry) => entry.id === id)
      ?? findEntry(model, (entry) => entry.id === id),
    reload,
    loadMore: useCallback(() => fetchMore(false), [fetchMore]),
    retryPage: useCallback(() => fetchMore(true), [fetchMore]),
    selectTab,
    openThread,
    loadOlderReplies,
  };
}
