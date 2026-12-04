import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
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
  const { bot } = useLocalSearchParams<{ bot?: string }>();
  const preselected = typeof bot === "string" ? bot : undefined;
  return beta ? <Redirect href="/replay" /> : <CommunityFeed key={preselected} preselected={preselected} />;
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
  const [botId, setBotId] = useState(preselected ?? "");
  const [includeReturns, setIncludeReturns] = useState(false);
  const [openPostId, setOpenPostId] = useState<string | null>(null);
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
    if (posted) { setBody(""); setIncludeReturns(false); }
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

  return <Page title="Community feed" subtitle="Share a strategy and compare replay notes">
    <WorkspaceSync />
    {feed.error && <View style={layout.stack}>
      <InlineMessage error>{feed.error}</InlineMessage>
      {feed.status === "error" && <Button onPress={() => void feed.reload()}>Retry</Button>}
    </View>}
    {openedPost ? <>
      <Button icon="arrow-back" variant="text" style={styles.back} onPress={() => setOpenPostId(null)}>Back to discussions</Button>
      {renderPost(openedPost, true)}
    </> : <>
      <View style={[layout.panel, styles.content]}>
        <View style={styles.composerRow}>
          <Avatar name={author} />
          <View style={layout.flex}>
            <Text style={styles.author}>Share a bot</Text>
            <TextInput accessibilityLabel="Post text" multiline maxLength={feedBodyMax} value={body}
              onChangeText={setBody} placeholder="What are you testing?" placeholderTextColor={colors.dim} style={styles.caption} />
          </View>
        </View>
        <View style={[layout.between, styles.botFooter]}>
          <View style={layout.flex}>
            {selected
              ? <Choice label="Bot to show" value={selected.id} choices={saved.map((bot) => ({ value: bot.id, label: bot.name }))} onChange={(value) => { setBotId(value); setIncludeReturns(false); }} />
              : <Label muted>Save a bot to share it here</Label>}
          </View>
          <Button style={styles.postButton} variant="primary" icon="paper-plane-outline"
            disabled={!model.ready || !selected || !body.trim() || feed.posting || (includeReturns && !attachment)} onPress={() => void publish()}>
            {feed.posting ? "Posting…" : "Post"}
          </Button>
        </View>
        {(attachment || includeReturns) && <View style={layout.stack}>
          <View style={layout.between}>
            <Label>Include paper returns</Label>
            <Switch accessibilityLabel="Include paper returns" value={includeReturns} onValueChange={setIncludeReturns} />
          </View>
          {includeReturns && (attachment ? <PaperReturnMini snapshot={attachment.snapshot} />
            : <Label muted>Paper returns are unavailable.</Label>)}
        </View>}
      </View>
      <Text accessibilityRole="header" style={styles.heading}>Discussions</Text>
      {feed.status === "loading" && <Label muted>Loading discussions…</Label>}
      {feed.status === "ready" && feed.posts.length === 0 && <Label muted>No community posts yet</Label>}
      {feed.posts.map((post) => renderPost(post))}
      {demo.post && renderPost(demo.post)}
    </>}
  </Page>;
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

  const comments = open ? post.comments : post.comments.slice(0, 2);
  const count = post.comments.length;
  const replies = `${count} ${count === 1 ? "reply" : "replies"}`;
  const likeLabel = post.likeCount ? `${post.likeCount} ${post.likeCount === 1 ? "like" : "likes"}` : "Like";

  return <View style={layout.panel}>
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
        {strategy.entry.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>)}
        <View style={[layout.between, styles.botFooter]}>
          <Label muted>{strategy.contracts} contracts · {formatMoney(strategy.maxEntryCostCents * centUnits)} cap</Label>
          {onUse && <Button icon="git-branch-outline" disabled={!ready} variant="text" onPress={onUse}>Use this bot</Button>}
        </View>
      </View>
      {post.paperReturn && <View style={layout.between}>
        <Label muted>Simulated paper return · Version {post.paperReturn.revisionNumber}</Label>
        <PaperReturnMini snapshot={post.paperReturn} />
      </View>}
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
    {(open || comments.length > 0) && <View style={styles.thread}>
      {open && <Text accessibilityRole="header" style={styles.heading}>{count ? replies : "Replies"}</Text>}
      {comments.map((comment) => <View key={comment.id} style={styles.replyRow}>
        <Avatar name={comment.authorName} small />
        <View style={layout.flex}>
          <View style={layout.row}>
            <Text style={styles.author}>{comment.authorName}</Text>
            <Label muted>{formatFeedTime(comment.createdAt)}</Label>
          </View>
          <Label>{comment.body}</Label>
          {open && comment.userId === accountId && <Button variant="text" onPress={() => onDeleteComment(comment.id)}>Delete reply</Button>}
        </View>
      </View>)}
      {open ? <>
        <Field label={demo ? "Write a practice reply" : "Write a reply"} multiline maxLength={feedCommentBodyMax}
          value={draft} onChangeText={setDraft} />
        <Button variant="primary" disabled={!draft.trim() || sending} onPress={() => void sendComment()}>{sending ? "Sending…" : "Reply"}</Button>
      </> : <Button variant="text" icon="arrow-forward-outline" onPress={onOpen}>
        {count > comments.length ? `View all ${count} replies` : "Open discussion"}
      </Button>}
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
  heading: { color: colors.ink, fontFamily: fonts.heading, fontSize: 20, marginTop: 4 },
  back: { alignSelf: "flex-start" },
  composerRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  caption: { paddingVertical: 8, minHeight: 60, color: colors.ink, fontFamily: fonts.body, fontSize: 16, lineHeight: 24, textAlignVertical: "top" },
  postButton: { alignSelf: "flex-end" },
  content: { padding: 16, gap: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  replyRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  author: { color: colors.ink, fontSize: 14, fontFamily: fonts.strong },
  body: { color: colors.ink, fontSize: 16, lineHeight: 24, fontFamily: fonts.body },
  botFooter: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 },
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
