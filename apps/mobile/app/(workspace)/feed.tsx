import { Link, Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { SafeAreaView as TabSafeAreaView } from "react-native-screens/experimental";
import {
  authorNameFromEmail, centUnits, conditionLabel, describeFeedFollowUp, exampleFromPost, feedBodyMax, feedCommentBodyMax,
  feedSourceId, formatFeedTime, formatMoney, parseFeedPostId, type FeedPost,
} from "@diskari/core";
import { comparisonToPublish, replayVersionLabel, savedBotSnapshots, useDemoDiscussion, useFeed, useOpenFeedSuggestion,
  type FeedEntry, type FeedTab, type FeedTabState, type FeedThread } from "@diskari/workspace";
import { useMobileWorkspace } from "../../src/context";
import { FeedPublicLink } from "../../src/feed-public-link";
import { useSession } from "../../src/session";
import { supabase } from "../../src/supabase";
import { WorkspaceSync } from "../../src/workspace-sync";
import { Brand, Button, Choice, Field, InlineMessage, Icon, Label, colors, fonts, layout, PaperReturnMini, SideTag } from "../../src/ui";

export default function Feed() {
  const { beta } = useMobileWorkspace();
  const { bot, compose, comparison, post } = useLocalSearchParams<{ bot?: string; compose?: string; comparison?: string; post?: string }>();
  const preselected = typeof bot === "string" ? bot : undefined;
  const comparisonId = typeof comparison === "string" ? comparison : undefined;
  const postId = parseFeedPostId(post);
  return beta ? <Redirect href="/replay" /> : <CommunityFeed key={JSON.stringify([preselected, compose, comparisonId, postId])}
    preselected={preselected} comparisonId={comparisonId} postId={postId} />;
}

function CommunityFeed({ preselected, comparisonId, postId }: { preselected?: string; comparisonId?: string; postId?: string }) {
  const { model, hosting } = useMobileWorkspace();
  const { session } = useSession();
  const router = useRouter();
  const accountId = session?.user.id ?? "";
  const email = session?.user.email ?? "";
  const author = authorNameFromEmail(email);
  const feed = useFeed(supabase, accountId, postId);
  const demo = useDemoDiscussion(accountId, author);
  const saved = useMemo(() => savedBotSnapshots(model.state.bots), [model.state.bots]);
  const [body, setBody] = useState("");
  const [composing, setComposing] = useState(Boolean(preselected || comparisonId));
  const [sharingComparison, setSharingComparison] = useState(Boolean(comparisonId));
  const [includeReplay, setIncludeReplay] = useState(false);
  const [botId, setBotId] = useState(preselected ?? "");
  const [includeReturns, setIncludeReturns] = useState(false);
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const [seen, setSeen] = useState<Record<FeedTab, boolean>>({ recommended: true, latest: false });
  const lists = useRef<Partial<Record<FeedTab, FlatList<FeedEntry>>>>({});
  const scrollTop = useRef<FeedTab | null>(null);
  const share = sharingComparison && model.comparisonShare?.id === comparisonId ? model.comparisonShare : undefined;
  const selected = share ? { id: share.botId, name: share.revision.strategy.name, revisionNumber: share.revision.number }
    : sharingComparison ? undefined : saved.find((bot) => bot.id === botId) ?? saved[0];
  const paper = selected && hosting.returns(selected.id);
  const attachment = paper && paper.snapshot.revisionNumber === selected?.revisionNumber ? paper : null;
  const canPost = model.ready && selected && (body.trim() || share) && !feed.posting && (!includeReturns || attachment);

  useEffect(() => {
    setSeen((current) => current[feed.tab] ? current : { ...current, [feed.tab]: true });
  }, [feed.tab]);

  useEffect(() => {
    const tab = scrollTop.current;
    if (!tab || feed.tab !== tab) return;
    scrollTop.current = null;
    requestAnimationFrame(() => lists.current[tab]?.scrollToOffset({ offset: 0, animated: false }));
  }, [feed.tab, feed.recommended.posts, feed.latest.posts]);

  async function publish() {
    if (!canPost || !selected) return;
    scrollTop.current = "latest";
    const posted = await feed.publish({
      authorName: author,
      body,
      botId: selected.id,
      revisionNumber: selected.revisionNumber,
      comparison: share ? comparisonToPublish(share, includeReplay) : undefined,
      returns: includeReturns && attachment ? {
        runId: attachment.runId, throughSequence: attachment.snapshot.points.at(-1)![2],
      } : undefined,
    });
    if (posted) {
      setBody("");
      setIncludeReturns(false);
      closeComposer();
    } else scrollTop.current = null;
  }

  function refresh() {
    scrollTop.current = feed.tab;
    lists.current[feed.tab]?.scrollToOffset({ offset: 0, animated: false });
    void feed.reload();
  }

  function closeComposer() {
    if (feed.posting) return;
    setComposing(false);
    if (sharingComparison) {
      setSharingComparison(false);
      setIncludeReplay(false);
      setIncludeReturns(false);
      setBody("");
      model.setComparisonShare(null);
    }
  }

  function closeDiscussion() {
    if (postId) router.replace("/feed");
    else setOpenPostId(null);
  }

  const openedPost = postId ? feed.focused : openPostId === demo.post?.id ? demo.post
    : feed.recommended.posts.find((post) => post.id === openPostId) ?? feed.latest.posts.find((post) => post.id === openPostId);
  const suggestion = useOpenFeedSuggestion(supabase, openedPost?.id);
  const inDiscussion = Boolean(openedPost || postId);

  function openDiscussion(id: string) {
    setOpenPostId(id);
    const post = id === demo.post?.id ? demo.post
      : feed.recommended.posts.find((item) => item.id === id) ?? feed.latest.posts.find((item) => item.id === id);
    if (post && id !== demo.post?.id) void feed.openThread(feedSourceId(post));
  }

  function renderPost(post: FeedEntry, open = false) {
    const sourceId = feedSourceId(post);
    const isDemo = post.id === demo.post?.id;
    return <FeedPostCard key={post.id} post={post} accountId={accountId} ready={model.ready} demo={isDemo} open={open}
      thread={open && !isDemo ? feed.threads[sourceId] : undefined}
      onOpen={() => openDiscussion(post.id)}
      onUse={isDemo ? undefined : () => {
        const bot = model.fork(exampleFromPost(post));
        router.push({ pathname: "/bots/[id]", params: { id: bot.id } });
      }}
      onDelete={post.userId === accountId ? () => { void feed.remove(post.id); if (open) closeDiscussion(); } : undefined}
      onPublicPreview={!isDemo && !post.repostOf && post.userId === accountId
        ? (enabled) => feed.setPublicPreview(post.id, enabled) : undefined}
      onLike={isDemo ? demo.like : () => void feed.like(sourceId)}
      onRepost={isDemo ? undefined : () => void feed.repost(post, author)}
      onComment={isDemo ? demo.comment : (text) => feed.comment(sourceId, author, text)}
      onDeleteComment={isDemo ? demo.removeComment : (id) => void feed.removeComment(sourceId, id)}
      onTrySuggestion={!isDemo && !post.repostOf && post.userId === accountId ? (replyId) => {
        void suggestion.open(replyId, (id, link) => router.push({ pathname: "/bots/[id]", params: { id, ...link } }));
      } : undefined}
      suggestionOpening={suggestion.opening} suggestionError={suggestion.error}
      onLoadOlder={!isDemo ? () => void feed.loadOlderReplies(sourceId) : undefined}
      onRetryReplies={!isDemo ? () => void feed.openThread(sourceId) : undefined} />;
  }

  const feedPage = <View style={layout.page}>
    <SafeAreaView edges={["top", "left", "right"]} style={layout.page}>
      <WorkspaceSync />
      {!inDiscussion && <View style={styles.toolbar}>
        <View accessibilityRole="tablist" style={styles.tabs}>
          {(["recommended", "latest"] as const).map((tab) => <Pressable key={tab} accessibilityRole="tab"
            accessibilityState={{ selected: feed.tab === tab }} onPress={() => feed.selectTab(tab)}
            style={[styles.tab, feed.tab === tab && styles.tabSelected]}>
            <Text style={[styles.tabLabel, feed.tab === tab && styles.tabLabelSelected]}>{tab === "recommended" ? "Recommended" : "Latest"}</Text>
          </Pressable>)}
        </View>
      </View>}
      <View style={layout.flex}>
        {seen.recommended && <Timeline tab="recommended" active={feed.tab === "recommended" && !inDiscussion} hidden={feed.tab !== "recommended" || inDiscussion}
          posts={feed.recommended.posts} cache={feed.recommended} error={feed.error} demo={demo.post} renderPost={renderPost}
          listRef={(node) => { lists.current.recommended = node ?? undefined; }}
          onRefresh={refresh} onLoadMore={() => void feed.loadMore()} onRetry={() => void feed.retryPage()} onViewLatest={() => feed.selectTab("latest")} />}
        {seen.latest && <Timeline tab="latest" active={feed.tab === "latest" && !inDiscussion} hidden={feed.tab !== "latest" || inDiscussion}
          posts={feed.latest.posts} cache={feed.latest} error={feed.error} demo={demo.post} renderPost={renderPost}
          listRef={(node) => { lists.current.latest = node ?? undefined; }}
          onRefresh={refresh} onLoadMore={() => void feed.loadMore()} onRetry={() => void feed.retryPage()} />}
        {inDiscussion && <KeyboardAvoidingView style={layout.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={layout.content}>
            <Brand />
            {feed.error !== "" && feed.pageError === null && <InlineMessage error>{feed.error}</InlineMessage>}
            <Button icon="arrow-back" variant="text" style={styles.back} onPress={closeDiscussion}>Back to discussions</Button>
            {openedPost ? renderPost(openedPost, true) : <View style={layout.stack}>
              <Label muted>{feed.focusStatus === "loading" ? "Loading discussion…"
                : feed.focusStatus === "error" ? "Diskari couldn’t load the discussion." : "This post is unavailable."}</Label>
              {feed.focusStatus === "error" && <Button onPress={() => void feed.loadFocused()}>Retry</Button>}
            </View>}
          </ScrollView>
        </KeyboardAvoidingView>}
      </View>
    </SafeAreaView>
    {!inDiscussion && <View pointerEvents="box-none" style={styles.composeDock}>
      <Pressable accessibilityRole="button" accessibilityLabel="Share a bot" onPress={() => setComposing(true)}
        style={({ pressed }) => [styles.composeButton, pressed && styles.composePressed]}>
        <Icon name="add" size={24} color={colors.accentInk} />
      </Pressable>
    </View>}
  </View>;

  return <>
    {Platform.OS === "ios" ? <TabSafeAreaView edges={{ bottom: true }} style={layout.page}>{feedPage}</TabSafeAreaView> : feedPage}
    {composing && <Modal visible presentationStyle="fullScreen" animationType="slide" onRequestClose={closeComposer}>
      <SafeAreaProvider>
        <SafeAreaView style={layout.page} accessibilityViewIsModal>
          <KeyboardAvoidingView style={layout.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <View style={styles.composeHeader}>
              <Button variant="text" disabled={feed.posting} onPress={closeComposer}>Cancel</Button>
              <Button variant="primary" disabled={!canPost}
                onPress={() => void publish()}>{feed.posting ? "Posting…" : "Post"}</Button>
            </View>
            <ScrollView contentContainerStyle={layout.content} keyboardShouldPersistTaps="handled">
              <Text style={styles.composeTitle} accessibilityRole="header">{sharingComparison ? "Share tested revision" : "Share a bot"}</Text>
              <TextInput accessibilityLabel="Post text" multiline maxLength={feedBodyMax} value={body}
                onChangeText={setBody} editable={!feed.posting} placeholder={sharingComparison ? "Add a note (optional)" : "What are you testing?"}
                placeholderTextColor={colors.dim} style={styles.caption} />
              {share ? <Label>{share.revision.strategy.name} · {replayVersionLabel(share.revision.number)}</Label>
                : sharingComparison ? <Label muted>Run the comparison again to share it.</Label>
                : selected ? <Choice label="Bot to show" value={selected.id} choices={saved.map((bot) => ({ value: bot.id, label: bot.name }))}
                onChange={(value) => { setBotId(value); setIncludeReturns(false); }} />
                : <Label muted>{model.ready ? "Save a bot to share it here" : "Loading saved bots…"}</Label>}
              {(attachment || includeReturns) && <View style={layout.stack}>
                <View style={layout.between}>
                  <Label>Include paper returns</Label>
                  <Switch accessibilityLabel="Include paper returns" value={includeReturns} onValueChange={setIncludeReturns}
                    trackColor={{ false: colors.control, true: colors.accent }} disabled={feed.posting} />
                </View>
                {includeReturns && !share && (attachment ? <View style={layout.inset}>
                  <Text style={styles.author}>{selected?.name}</Text>
                  <PaperReturnMini snapshot={attachment.snapshot} wide />
                </View> : <Label muted>Paper returns are unavailable.</Label>)}
              </View>}
              {share && <>
                {share.followUp.replay ? <View style={layout.between}>
                  <Label>Include historical replay comparison</Label>
                  <Switch accessibilityLabel="Include historical replay comparison" value={includeReplay} onValueChange={setIncludeReplay}
                    trackColor={{ false: colors.control, true: colors.accent }} disabled={feed.posting} />
                </View> : <Label muted>Only comparisons on Diskari’s built-in sample quotes can be attached.</Label>}
                <View style={layout.inset}>
                  <Text accessibilityRole="header" style={layout.sectionTitle}>Post preview</Text>
                  <Label>{author}</Label>
                  {body.trim() ? <Text style={styles.body}>{body.trim()}</Text> : null}
                  <FeedBot post={{ strategy: share.revision.strategy, kalshiTarget: share.revision.kalshiTarget,
                    paperReturn: includeReturns ? attachment?.snapshot : undefined }} ready={false} />
                  <FollowUpDetails post={{ strategy: share.revision.strategy, revisionNumber: share.revision.number,
                    followUp: { ...share.followUp, replay: includeReplay ? share.followUp.replay : undefined } }} />
                </View>
              </>}
              {feed.error !== "" && <InlineMessage error>{feed.error}</InlineMessage>}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>}
  </>;
}

function Timeline({ tab, active, hidden, posts, cache, error, demo, renderPost, listRef, onRefresh, onLoadMore, onRetry, onViewLatest }: {
  tab: FeedTab;
  active: boolean;
  hidden: boolean;
  posts: FeedEntry[];
  cache: FeedTabState;
  error: string;
  demo: FeedEntry | null;
  renderPost: (post: FeedEntry) => ReactElement;
  listRef: (node: FlatList<FeedEntry> | null) => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onRetry: () => void;
  onViewLatest?: () => void;
}) {
  const done = cache.status === "ready" && !cache.hasMore && !cache.loadingMore && cache.pageError === null;
  return <FlatList ref={listRef} data={posts} keyExtractor={(post) => post.id} renderItem={({ item }) => renderPost(item)}
    style={[styles.list, hidden && styles.hidden]} contentContainerStyle={styles.listContent}
    keyboardShouldPersistTaps="handled" onEndReachedThreshold={0.4}
    onEndReached={() => { if (active && cache.hasMore && !cache.loadingMore && cache.pageError !== "more") onLoadMore(); }}
    refreshControl={<RefreshControl refreshing={active && cache.refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
    ListHeaderComponent={<View style={styles.header}>
      <Brand />
      {active && error !== "" && (posts.length === 0 || cache.pageError === null) && <View style={layout.stack}>
        <InlineMessage error>{error}</InlineMessage>
        {posts.length === 0 && <Button onPress={onRefresh}>Retry</Button>}
      </View>}
      {active && (cache.status === "loading" || cache.status === "idle") && posts.length === 0 && <Label muted>Loading discussions…</Label>}
      {done && posts.length === 0 && <Label muted>No community posts yet</Label>}
    </View>}
    ListFooterComponent={<View style={styles.footer}>
      {cache.loadingMore && <Label muted>Loading discussions…</Label>}
      {cache.pageError === "more" && <>
        <InlineMessage error>{error}</InlineMessage>
        <Button onPress={onRetry}>Retry</Button>
      </>}
      {cache.pageError === "load" && posts.length > 0 && <>
        <InlineMessage error>{error}</InlineMessage>
        <Button onPress={onRefresh}>Retry</Button>
      </>}
      {cache.hasMore && !cache.loadingMore && cache.pageError !== "more" && <Button onPress={onLoadMore}>Load more</Button>}
      {done && demo && renderPost(demo)}
      {done && tab === "recommended" && onViewLatest && <Button onPress={onViewLatest}>View latest</Button>}
    </View>} />;
}

function FeedPostCard({ post, accountId, ready, demo, open, thread, onOpen, onUse, onPublicPreview, onDelete, onLike, onRepost, onComment, onDeleteComment, onTrySuggestion, suggestionOpening, suggestionError, onLoadOlder, onRetryReplies }: {
  post: FeedEntry;
  accountId: string;
  ready: boolean;
  demo: boolean;
  open: boolean;
  thread?: FeedThread;
  onOpen: () => void;
  onUse?: () => void;
  onPublicPreview?: (enabled: boolean) => Promise<boolean>;
  onDelete?: () => void;
  onLike: () => void;
  onRepost?: () => void;
  onComment: (body: string) => Promise<boolean>;
  onDeleteComment: (commentId: string) => void;
  onTrySuggestion?: (commentId: string) => void;
  suggestionOpening?: boolean;
  suggestionError?: string;
  onLoadOlder?: () => void;
  onRetryReplies?: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const author = post.originalAuthorName ?? post.authorName;

  async function sendComment() {
    if (!draft.trim() || sending) return;
    setSending(true);
    const saved = await onComment(draft);
    setSending(false);
    if (saved) setDraft("");
  }

  const count = post.replyCount;
  const replies = `${count} ${count === 1 ? "reply" : "replies"}`;
  const threadReplies = demo ? post.comments : (thread?.comments ?? []);
  const likeLabel = post.likeCount ? `${post.likeCount} ${post.likeCount === 1 ? "like" : "likes"}` : "Like";

  return <View style={open ? layout.panel : styles.timelinePost}>
    <View style={styles.content}>
      {demo && <Label muted>Demo discussion · Fictional conversation</Label>}
      {post.repostOf && <Label muted>{post.authorName} reposted</Label>}
      <View style={styles.row}>
        <Avatar name={author} />
        <View style={layout.flex}>
          <Text style={styles.author}>{author}</Text>
          <Label muted>{formatFeedTime(post.createdAt)}</Label>
        </View>
        {onDelete && <Button variant="text" onPress={onDelete}>{post.repostOf ? "Undo" : "Delete"}</Button>}
      </View>
      {post.body ? <Text style={styles.body}>{post.body}</Text> : null}
      <FeedBot post={post} ready={ready} onUse={onUse} />
      <FollowUpDetails post={post} />
      {onPublicPreview && <FeedPublicLink postId={post.id} enabled={Boolean(post.publicPreview)} onChange={onPublicPreview} />}
      <View style={styles.actions}>
        {!open && <Button icon="chatbubble-outline" variant="text" onPress={onOpen}>{count ? replies : "Reply"}</Button>}
        <Pressable accessibilityRole="togglebutton" accessibilityState={{ checked: post.liked }} onPress={onLike}
          style={({ pressed }) => [styles.like, pressed && styles.pressed]}>
          <Icon name={post.liked ? "heart" : "heart-outline"} size={17} color={post.liked ? colors.accent : colors.muted} />
          <Text style={[styles.likeLabel, post.liked && styles.liked]}>{likeLabel}</Text>
        </Pressable>
        {onRepost && <Button icon="repeat-outline" variant={post.reposted ? "primary" : "text"} onPress={onRepost}>
          {post.repostCount ? `${post.repostCount} ${post.repostCount === 1 ? "repost" : "reposts"}` : "Repost"}
        </Button>}
      </View>
    </View>
    {open && <View style={styles.thread}>
      <Text accessibilityRole="header" style={styles.heading}>{count ? replies : "Replies"}</Text>
      {thread?.status === "loading" && <Label muted>Loading replies…</Label>}
      {thread?.status === "error" && onRetryReplies && <>
        <InlineMessage error>Diskari couldn’t load those replies.</InlineMessage>
        <Button onPress={onRetryReplies}>Retry</Button>
      </>}
      {thread?.hasOlder && !thread.loadingOlder && !thread.olderError && onLoadOlder && <Button onPress={onLoadOlder}>Load older replies</Button>}
      {thread?.loadingOlder && <Label muted>Loading older replies…</Label>}
      {thread?.olderError && onLoadOlder && <>
        <InlineMessage error>Diskari couldn’t load those replies.</InlineMessage>
        <Button onPress={onLoadOlder}>Retry</Button>
      </>}
      {threadReplies.map((comment) => <View key={comment.id} style={styles.replyRow}>
        <Avatar name={comment.authorName} small />
        <View style={layout.flex}>
          <View style={layout.row}>
            <Text style={styles.author}>{comment.authorName}</Text>
            <Label muted>{formatFeedTime(comment.createdAt)}</Label>
          </View>
          <Label>{comment.body}</Label>
          <View style={layout.row}>
            {onTrySuggestion && <Button variant="text" disabled={!ready || suggestionOpening} onPress={() => onTrySuggestion(comment.id)}>Try this suggestion</Button>}
            {comment.userId === accountId && <Button variant="text" onPress={() => onDeleteComment(comment.id)}>Delete reply</Button>}
          </View>
        </View>
      </View>)}
      {!!suggestionError && <InlineMessage error>{suggestionError}</InlineMessage>}
      <Field label={demo ? "Write a practice reply" : "Write a reply"} multiline maxLength={feedCommentBodyMax}
        value={draft} onChangeText={setDraft} />
      <Button variant="primary" disabled={!draft.trim() || sending} onPress={() => void sendComment()}>{sending ? "Sending…" : "Reply"}</Button>
    </View>}
  </View>;
}

function FeedBot({ post, ready, onUse }: {
  post: Pick<FeedPost, "strategy" | "kalshiTarget" | "paperReturn">; ready: boolean; onUse?: () => void;
}) {
  const { strategy, kalshiTarget } = post;
  return <View style={layout.inset}>
    <View style={layout.between}>
      <Text style={styles.author}>{strategy.name}</Text>
      <SideTag side={strategy.side} />
    </View>
    {Boolean(strategy.description) && <Label muted>{strategy.description}</Label>}
    {kalshiTarget && <Label muted>{kalshiTarget.title} · {kalshiTarget.ticker}</Label>}
    <Text style={styles.author}>Entry rules</Text>
    {strategy.entry.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>)}
    <View style={layout.stack}>
      <Label muted>{strategy.contracts} {strategy.contracts === 1 ? "contract" : "contracts"} · {formatMoney(strategy.maxEntryCostCents * centUnits)} cap</Label>
      {onUse && <Button disabled={!ready} onPress={onUse}>Use this bot</Button>}
    </View>
    {post.paperReturn && <View style={layout.divider}><PaperReturnMini snapshot={post.paperReturn} wide /></View>}
  </View>;
}

function FollowUpDetails({ post }: {
  post: Pick<FeedPost, "strategy" | "revisionNumber" | "followUp" | "sourcePostId" | "sourceAvailable">;
}) {
  if (!post.followUp) return null;
  const { credit, changes, evidence } = describeFeedFollowUp(post.followUp, post.strategy);
  const version = replayVersionLabel(post.revisionNumber ?? 0);
  return <View style={layout.stack}>
    <Label muted>{credit}</Label>
    {post.sourceAvailable && post.sourcePostId && <Link style={styles.sourceLink} href={{ pathname: "/feed", params: { post: post.sourcePostId } }}>
      View source post
    </Link>}
    <Text style={styles.author}>{version} strategy changes</Text>
    {changes.length ? changes.map(({ label, before, after }) => <View style={layout.inset} key={label}>
      <Label>{label}</Label><Label muted>Original · {before || "—"}</Label><Label>{version} · {after || "—"}</Label>
    </View>) : <Label muted>No strategy changes.</Label>}
    {evidence && <View style={layout.inset}>
      <Text accessibilityRole="header" style={layout.sectionTitle}>Historical replay comparison</Text>
      <Label muted>{evidence.dataset}</Label><Label muted>{evidence.dates}</Label><Label muted>{evidence.assumptions}</Label>
      <Label>Original · {evidence.original}</Label><Label>{version} · {evidence.tested}</Label>
    </View>}
  </View>;
}

function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  const initials = name.trim().split(/[._\-\s]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("");
  return <View accessible={false} importantForAccessibility="no" style={[styles.avatar, small && styles.smallAvatar]}>
    <Text style={styles.avatarText}>{(initials || "?").toUpperCase()}</Text>
  </View>;
}

const styles = StyleSheet.create({
  sourceLink: { color: colors.accent, fontFamily: fonts.strong, textDecorationLine: "underline", alignSelf: "flex-start", paddingVertical: 8 },
  toolbar: { paddingHorizontal: 16, paddingTop: 8, width: "100%", maxWidth: 680, alignSelf: "center" },
  tabs: { flexDirection: "row", gap: 4, padding: 4, borderWidth: 1, borderColor: colors.control, borderRadius: 8, backgroundColor: colors.inset },
  tab: { flex: 1, minHeight: 36, borderRadius: 6, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "transparent" },
  tabSelected: { backgroundColor: colors.raised, borderColor: colors.control },
  tabLabel: { color: colors.muted, fontFamily: fonts.medium, fontSize: 13 },
  tabLabelSelected: { color: colors.accent },
  list: { flex: 1 },
  hidden: { display: "none" },
  listContent: { paddingBottom: 88, width: "100%", maxWidth: 680, alignSelf: "center" },
  header: { gap: 12, paddingHorizontal: 16, paddingTop: 16 },
  footer: { gap: 12, padding: 16 },
  timelinePost: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  composeDock: { position: "absolute", bottom: 16, width: "100%", maxWidth: 680, alignSelf: "center", alignItems: "flex-end", paddingHorizontal: 16 },
  composeButton: { width: 52, height: 52, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent },
  composePressed: { opacity: 0.76 },
  composeHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 8,
    width: "100%", maxWidth: 680, alignSelf: "center", borderBottomWidth: 1, borderBottomColor: colors.line },
  composeTitle: { color: colors.ink, fontFamily: fonts.heading, fontSize: 28, lineHeight: 32 },
  heading: { color: colors.ink, fontFamily: fonts.heading, fontSize: 20, marginTop: 4 },
  back: { alignSelf: "flex-start" },
  caption: { padding: 12, minHeight: 104, color: colors.ink, backgroundColor: colors.inset, borderWidth: 1, borderColor: colors.control,
    borderRadius: 8, fontFamily: fonts.body, fontSize: 16, lineHeight: 24, textAlignVertical: "top" },
  content: { padding: 16, gap: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  replyRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  author: { color: colors.ink, fontSize: 14, fontFamily: fonts.strong },
  body: { color: colors.ink, fontSize: 16, lineHeight: 24, fontFamily: fonts.body },
  liked: { color: colors.accent },
  actions: { flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" },
  like: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40, paddingHorizontal: 8 },
  likeLabel: { color: colors.muted, fontFamily: fonts.medium, fontSize: 13 },
  pressed: { backgroundColor: colors.raised, borderRadius: 8 },
  thread: { borderTopWidth: 1, borderTopColor: colors.line, padding: 16, gap: 12 },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.raised },
  smallAvatar: { width: 32, height: 32 },
  avatarText: { color: colors.muted, fontFamily: fonts.heading, fontSize: 13 },
});
