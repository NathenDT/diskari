import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useRef, useState, type ComponentRef } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { SafeAreaView as TabSafeAreaView } from "react-native-screens/experimental";
import {
  authorNameFromEmail, centUnits, conditionLabel, exampleFromPost, feedBodyMax, feedCommentBodyMax, feedSourceId,
  formatFeedTime, formatMoney,
} from "@diskari/core";
import { savedBotSnapshots, useDemoDiscussion, useFeed, type FeedEntry } from "@diskari/workspace";
import { useMobileWorkspace } from "../../src/context";
import { useSession } from "../../src/session";
import { supabase } from "../../src/supabase";
import { WorkspaceSync } from "../../src/workspace-sync";
import { Button, Choice, Field, InlineMessage, Icon, Label, colors, fonts, layout, Page, PaperReturnMini, SideTag } from "../../src/ui";

export default function Feed() {
  const { beta } = useMobileWorkspace();
  const { bot, compose } = useLocalSearchParams<{ bot?: string; compose?: string }>();
  const preselected = typeof bot === "string" ? bot : undefined;
  return beta ? <Redirect href="/replay" /> : <CommunityFeed key={preselected ? `${preselected}:${compose ?? ""}` : undefined} preselected={preselected} />;
}

function CommunityFeed({ preselected }: { preselected?: string }) {
  const { model, hosting } = useMobileWorkspace();
  const { session } = useSession();
  const router = useRouter();
  const accountId = session?.user.id ?? "";
  const email = session?.user.email ?? "";
  const author = authorNameFromEmail(email);
  const feed = useFeed(supabase, accountId);
  const demo = useDemoDiscussion(accountId, author);
  const saved = useMemo(() => savedBotSnapshots(model.state.bots), [model.state.bots]);
  const [body, setBody] = useState("");
  const [composing, setComposing] = useState(Boolean(preselected));
  const [botId, setBotId] = useState(preselected ?? "");
  const [includeReturns, setIncludeReturns] = useState(false);
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const feedScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const selected = saved.find((bot) => bot.id === botId) ?? saved[0];
  const paper = selected && hosting.returns(selected.id);
  const attachment = paper && paper.snapshot.revisionNumber === selected?.revisionNumber ? paper : null;

  async function publish() {
    if (!model.ready || !selected || !body.trim() || feed.posting || (includeReturns && !attachment)) return;
    const posted = await feed.publish({
      authorName: author,
      body,
      marketId: selected.marketId,
      strategy: selected.strategy,
    }, includeReturns && attachment ? {
      botId: selected.id, revisionNumber: selected.revisionNumber, runId: attachment.runId,
      throughSequence: attachment.snapshot.points.at(-1)![2],
    } : undefined);
    if (posted) {
      setBody("");
      setIncludeReturns(false);
      setComposing(false);
      feedScroll.current?.scrollTo({ y: 0, animated: false });
    }
  }

  function closeComposer() {
    if (!feed.posting) setComposing(false);
  }

  const openedPost = openPostId === demo.post?.id ? demo.post : feed.posts.find((post) => post.id === openPostId);

  function renderPost(post: FeedEntry, open = false) {
    const sourceId = feedSourceId(post);
    const isDemo = post.id === demo.post?.id;
    return <FeedPostCard key={post.id} post={post} accountId={accountId} ready={model.ready} demo={isDemo} open={open}
      onOpen={() => setOpenPostId(post.id)}
      onUse={isDemo ? undefined : () => {
        const bot = model.fork(exampleFromPost(post));
        router.push({ pathname: "/bots/[id]", params: { id: bot.id } });
      }}
      onDelete={post.userId === accountId ? () => { void feed.remove(post.id); if (open) setOpenPostId(null); } : undefined}
      onLike={isDemo ? demo.like : () => void feed.like(sourceId)}
      onRepost={isDemo ? undefined : () => void feed.repost(post, author)}
      onComment={isDemo ? demo.comment : (text) => feed.comment(sourceId, author, text)}
      onDeleteComment={isDemo ? demo.removeComment : (id) => void feed.removeComment(sourceId, id)} />;
  }

  const feedPage = <View style={layout.page}>
    <Page brand scrollRef={feedScroll} contentStyle={!openedPost && styles.feedContent}>
      <WorkspaceSync />
      {feed.error !== "" && <View style={layout.stack}>
        <InlineMessage error>{feed.error}</InlineMessage>
        {feed.status === "error" && <Button onPress={() => void feed.reload()}>Retry</Button>}
      </View>}
      {openedPost ? <>
        <Button icon="arrow-back" variant="text" style={styles.back} onPress={() => setOpenPostId(null)}>Back to discussions</Button>
        {renderPost(openedPost, true)}
      </> : <>
        {feed.status === "loading" && <Label muted>Loading discussions…</Label>}
        {feed.status === "ready" && feed.posts.length === 0 && <Label muted>No community posts yet</Label>}
        {(feed.posts.length > 0 || demo.post) && <View style={[layout.panel, styles.timeline]}>
          {feed.posts.map((post) => renderPost(post))}
          {demo.post && renderPost(demo.post)}
        </View>}
      </>}
    </Page>
    {!openedPost && <View pointerEvents="box-none" style={styles.composeDock}>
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
              <Button variant="primary" disabled={!model.ready || !selected || !body.trim() || feed.posting || (includeReturns && !attachment)}
                onPress={() => void publish()}>{feed.posting ? "Posting…" : "Post"}</Button>
            </View>
            <ScrollView contentContainerStyle={layout.content} keyboardShouldPersistTaps="handled">
              <Text style={styles.composeTitle} accessibilityRole="header">Share a bot</Text>
              <TextInput accessibilityLabel="Post text" multiline maxLength={feedBodyMax} value={body}
                onChangeText={setBody} editable={!feed.posting} placeholder="What are you testing?"
                placeholderTextColor={colors.dim} style={styles.caption} />
              {selected ? <Choice label="Bot to show" value={selected.id} choices={saved.map((bot) => ({ value: bot.id, label: bot.name }))}
                onChange={(value) => { setBotId(value); setIncludeReturns(false); }} />
                : <Label muted>{model.ready ? "Save a bot to share it here" : "Loading saved bots…"}</Label>}
              {(attachment || includeReturns) && <View style={layout.stack}>
                <View style={layout.between}>
                  <Label>Include paper returns</Label>
                  <Switch accessibilityLabel="Include paper returns" value={includeReturns} onValueChange={setIncludeReturns}
                    trackColor={{ false: colors.control, true: colors.accent }} disabled={feed.posting} />
                </View>
                {includeReturns && (attachment ? <View style={layout.inset}>
                  <Text style={styles.author}>{selected?.name}</Text>
                  <PaperReturnMini snapshot={attachment.snapshot} wide />
                </View> : <Label muted>Paper returns are unavailable.</Label>)}
              </View>}
              {feed.error !== "" && <InlineMessage error>{feed.error}</InlineMessage>}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>}
  </>;
}

function FeedPostCard({ post, accountId, ready, demo, open, onOpen, onUse, onDelete, onLike, onRepost, onComment, onDeleteComment }: {
  post: FeedEntry;
  accountId: string;
  ready: boolean;
  demo: boolean;
  open: boolean;
  onOpen: () => void;
  onUse?: () => void;
  onDelete?: () => void;
  onLike: () => void;
  onRepost?: () => void;
  onComment: (body: string) => Promise<boolean>;
  onDeleteComment: (commentId: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const author = post.originalAuthorName ?? post.authorName;
  const { strategy } = post;

  async function sendComment() {
    if (!draft.trim() || sending) return;
    setSending(true);
    const saved = await onComment(draft);
    setSending(false);
    if (saved) setDraft("");
  }

  const count = post.comments.length;
  const replies = `${count} ${count === 1 ? "reply" : "replies"}`;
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
      <Text style={styles.body}>{post.body}</Text>
      <View style={layout.inset}>
        <View style={layout.between}>
          <Text style={styles.author}>{strategy.name}</Text>
          <SideTag side={strategy.side} />
        </View>
        {Boolean(strategy.description) && <Label muted>{strategy.description}</Label>}
        <Text style={styles.author}>Entry rules</Text>
        {strategy.entry.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>)}
        <View style={layout.stack}>
          <Label muted>{strategy.contracts} {strategy.contracts === 1 ? "contract" : "contracts"} · {formatMoney(strategy.maxEntryCostCents * centUnits)} cap</Label>
          {onUse && <Button disabled={!ready} onPress={onUse}>Use this bot</Button>}
        </View>
        {post.paperReturn && <View style={layout.divider}><PaperReturnMini snapshot={post.paperReturn} wide /></View>}
      </View>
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
      {post.comments.map((comment) => <View key={comment.id} style={styles.replyRow}>
        <Avatar name={comment.authorName} small />
        <View style={layout.flex}>
          <View style={layout.row}>
            <Text style={styles.author}>{comment.authorName}</Text>
            <Label muted>{formatFeedTime(comment.createdAt)}</Label>
          </View>
          <Label>{comment.body}</Label>
          {comment.userId === accountId && <Button variant="text" onPress={() => onDeleteComment(comment.id)}>Delete reply</Button>}
        </View>
      </View>)}
      <Field label={demo ? "Write a practice reply" : "Write a reply"} multiline maxLength={feedCommentBodyMax}
        value={draft} onChangeText={setDraft} />
      <Button variant="primary" disabled={!draft.trim() || sending} onPress={() => void sendComment()}>{sending ? "Sending…" : "Reply"}</Button>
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
  feedContent: { paddingBottom: 88 },
  timeline: { overflow: "hidden" },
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
