import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  authorNameFromEmail, centUnits, conditionLabel, exampleFromPost, examples, feedBodyMax, feedCommentBodyMax, feedSourceId,
  formatFeedTime, formatMoney, type CommunityExample,
} from "@diskari/core";
import { savedBotSnapshots, useFeed, type FeedEntry } from "@diskari/workspace";
import { useMobileWorkspace } from "../../src/context";
import { useSession } from "../../src/session";
import { supabase } from "../../src/supabase";
import { WorkspaceSync } from "../../src/workspace-sync";
import { Button, Card, Choice, Field, InlineMessage, Label, colors, layout, Page } from "../../src/ui";

export default function Discover() {
  const { model } = useMobileWorkspace();
  const { session } = useSession();
  const router = useRouter();
  const accountId = session?.user.id ?? "";
  const email = session?.user.email ?? "";
  const author = authorNameFromEmail(email);
  const feed = useFeed(supabase, accountId);
  const saved = useMemo(() => savedBotSnapshots(model.state.bots), [model.state.bots]);
  const [body, setBody] = useState("");
  const [botId, setBotId] = useState("");
  const [open, setOpen] = useState<{ kind: "post" | "sample"; id: string } | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const selected = saved.find((bot) => bot.id === botId) ?? saved[0];

  useEffect(() => {
    if (!saved.some((bot) => bot.id === botId)) setBotId(saved[0]?.id ?? "");
  }, [saved, botId]);

  async function signOut() {
    if (!supabase || signingOut) return;
    setSigningOut(true);
    setSignOutError(false);
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      setSignOutError(Boolean(error));
    } catch {
      setSignOutError(true);
    } finally {
      setSigningOut(false);
    }
  }

  async function publish() {
    if (!model.ready || !selected || !body.trim() || feed.posting) return;
    const posted = await feed.publish({
      authorName: author,
      body,
      marketId: selected.marketId,
      strategy: selected.strategy,
    });
    if (posted) setBody("");
  }

  const openedPost = open?.kind === "post" ? feed.posts.find((post) => post.id === open.id) : undefined;
  const openedSample = open?.kind === "sample" ? examples.find((example) => example.id === open.id) : undefined;

  if (openedPost) return <Page title="Post" subtitle={`@${openedPost.originalAuthorName ?? openedPost.authorName}`}
    action={<Button onPress={() => setOpen(null)}>Back</Button>}>
    <FeedPostCard post={openedPost} accountId={accountId} authorName={author} ready={model.ready} open
      onOpen={() => undefined}
      onUse={() => { model.fork(exampleFromPost(openedPost)); router.navigate("/bots"); }}
      onDelete={() => { void feed.remove(openedPost.id); setOpen(null); }}
      onLike={() => void feed.like(feedSourceId(openedPost))}
      onRepost={() => void feed.repost(openedPost, author)}
      onComment={(text) => feed.comment(feedSourceId(openedPost), author, text)}
      onDeleteComment={(commentId) => void feed.removeComment(feedSourceId(openedPost), commentId)} />
  </Page>;

  if (openedSample) return <Page title="Post" subtitle={`@${openedSample.creator}`}
    action={<Button onPress={() => setOpen(null)}>Back</Button>}>
    <SamplePost example={openedSample} ready={model.ready} open
      onOpen={() => undefined}
      onUse={() => { model.fork(openedSample); router.navigate("/bots"); }}
      onUseComment={(comment) => { model.fork(openedSample, comment); router.navigate("/bots"); }} />
  </Page>;

  return <Page title="Feed" subtitle="Post what you want and show a bot from your account"
    action={<Button disabled={signingOut || model.syncStatus === "saving"} onPress={signOut}>{signingOut ? "Signing out…" : "Sign out"}</Button>}>
    <WorkspaceSync />
    {signOutError && <InlineMessage error>Couldn’t sign out. Try again.</InlineMessage>}
    <Card title="New post" note={`@${author}`} icon="create-outline">
      <Field label="What do you want to say?" multiline maxLength={feedBodyMax} value={body} onChangeText={setBody} placeholder="Say what you want" />
      {selected
        ? <Choice label="Bot to show" value={selected.id} choices={saved.map((bot) => ({ value: bot.id, label: bot.name }))} onChange={setBotId} />
        : <InlineMessage>Save a bot before you can show one here.</InlineMessage>}
      {feed.error && <InlineMessage error>{feed.error}</InlineMessage>}
      {feed.status === "error" && <Button onPress={() => void feed.reload()}>Retry</Button>}
      <Button variant="primary" icon="paper-plane-outline" disabled={!model.ready || !selected || !body.trim() || feed.posting} onPress={() => void publish()}>
        {feed.posting ? "Posting…" : "Post"}
      </Button>
    </Card>

    {feed.status === "loading" && <Label muted>Loading the feed…</Label>}
    {feed.posts.map((post) => <FeedPostCard key={post.id} post={post} accountId={accountId} authorName={author} ready={model.ready}
      onOpen={() => setOpen({ kind: "post", id: post.id })}
      onUse={() => { model.fork(exampleFromPost(post)); router.navigate("/bots"); }}
      onDelete={() => void feed.remove(post.id)}
      onLike={() => void feed.like(feedSourceId(post))}
      onRepost={() => void feed.repost(post, author)}
      onComment={(text) => feed.comment(feedSourceId(post), author, text)}
      onDeleteComment={(commentId) => void feed.removeComment(feedSourceId(post), commentId)} />)}

    <Text style={layout.sectionTitle}>Sample strategies</Text>
    {examples.map((example) => <SamplePost key={example.id} example={example} ready={model.ready}
      onOpen={() => setOpen({ kind: "sample", id: example.id })}
      onUse={() => { model.fork(example); router.navigate("/bots"); }}
      onUseComment={(comment) => { model.fork(example, comment); router.navigate("/bots"); }} />)}
  </Page>;
}

function FeedPostCard({ post, accountId, authorName, ready, open = false, onOpen, onUse, onDelete, onLike, onRepost, onComment, onDeleteComment }: {
  post: FeedEntry;
  accountId: string;
  authorName: string;
  ready: boolean;
  open?: boolean;
  onOpen: () => void;
  onUse: () => void;
  onDelete: () => void;
  onLike: () => void;
  onRepost: () => void;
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

  return <View style={styles.post}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Open post by ${author}`} onPress={onOpen} style={styles.row}>
      <View style={styles.avatar}><Text style={styles.avatarText}>{(author.slice(0, 1) || "?").toUpperCase()}</Text></View>
      <View style={layout.flex}>
        {post.repostOf && <Label muted>{post.authorName} reposted</Label>}
        <View style={layout.between}>
          <Label>{author}</Label>
          <Label muted>{formatFeedTime(post.createdAt)}</Label>
        </View>
        <Label>{post.body}</Label>
        <View style={layout.inset}>
          <Label>{strategy.name}</Label>
          <Label muted>{strategy.side.toUpperCase()} · {strategy.description}</Label>
          {strategy.entry.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>)}
          <Label muted>{strategy.contracts} contracts per entry · {formatMoney(strategy.maxEntryCostCents * centUnits)} cost cap</Label>
        </View>
      </View>
    </Pressable>
    <View style={styles.actions}>
      <Button icon="chatbubble-outline" variant="text" onPress={onOpen}>{post.comments.length > 0 ? String(post.comments.length) : "Comment"}</Button>
      <Button icon="repeat-outline" variant={post.reposted ? "primary" : "text"} onPress={onRepost}>{post.repostCount > 0 ? String(post.repostCount) : "Repost"}</Button>
      <Button icon={post.liked ? "heart" : "heart-outline"} variant={post.liked ? "primary" : "text"} onPress={onLike}>{post.likeCount > 0 ? String(post.likeCount) : "Like"}</Button>
      <Button icon="git-branch-outline" disabled={!ready} variant="text" onPress={onUse}>Use this bot</Button>
      {post.userId === accountId && <Button variant="text" onPress={onDelete}>{post.repostOf ? "Undo" : "Delete"}</Button>}
    </View>
    {open && <View style={layout.divider}>
      <Text style={layout.sectionTitle}>Comments</Text>
      {post.comments.length === 0 && <Label muted>No comments yet.</Label>}
      {post.comments.map((comment) => <View key={comment.id} style={layout.inset}>
        <Label>@{comment.authorName}</Label>
        <Label muted>{comment.body}</Label>
        {comment.userId === accountId && <Button variant="text" onPress={() => onDeleteComment(comment.id)}>Delete</Button>}
      </View>)}
      <Field label={`Comment as @${authorName}`} maxLength={feedCommentBodyMax} value={draft} onChangeText={setDraft} placeholder="Post your comment" />
      <Button variant="primary" disabled={!draft.trim() || sending} onPress={() => void sendComment()}>{sending ? "Sending…" : "Reply"}</Button>
    </View>}
  </View>;
}

function SamplePost({ example, ready, open = false, onOpen, onUse, onUseComment }: {
  example: CommunityExample;
  ready: boolean;
  open?: boolean;
  onOpen: () => void;
  onUse: () => void;
  onUseComment: (comment: CommunityExample["comments"][number]) => void;
}) {
  const { strategy } = example;
  return <View style={styles.post}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Open post by ${example.creator}`} onPress={onOpen} style={styles.row}>
      <View style={styles.avatar}><Text style={styles.avatarText}>{example.creator.slice(0, 1).toUpperCase()}</Text></View>
      <View style={layout.flex}>
        <View style={layout.between}>
          <Label>{example.creator}</Label>
          <Label muted>{example.category}</Label>
        </View>
        <View style={layout.inset}>
          <Label>{strategy.name}</Label>
          <Label muted>{strategy.description}</Label>
          <Label muted>{strategy.side.toUpperCase()} · Match {strategy.entry.match}</Label>
          {strategy.entry.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>)}
          <Label muted>{strategy.contracts} contracts per entry · {formatMoney(strategy.maxEntryCostCents * centUnits)} cost cap</Label>
        </View>
      </View>
    </Pressable>
    <View style={styles.actions}>
      <Button icon="chatbubble-outline" variant="text" onPress={onOpen}>{example.comments.length > 0 ? String(example.comments.length) : "Comment"}</Button>
      <Button icon="git-branch-outline" disabled={!ready} variant="text" onPress={onUse}>Use this bot</Button>
    </View>
    {open && <View style={layout.divider}>
      <Text style={layout.sectionTitle}>Comments</Text>
      {example.comments.map((comment) => <View key={comment.id} style={layout.inset}>
        <Label>@{comment.author}</Label>
        <Label muted>{comment.text}</Label>
        <Button variant="text" disabled={!ready} onPress={() => onUseComment(comment)}>Use this comment</Button>
      </View>)}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  post: { paddingVertical: 14, borderTopWidth: 1, borderTopColor: colors.line, gap: 8 },
  row: { flexDirection: "row", gap: 12 },
  actions: { flexDirection: "row", alignItems: "center", gap: 4, marginLeft: 52, flexWrap: "wrap" },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.accentDark },
  avatarText: { color: colors.accent, fontWeight: "700", fontSize: 15 },
});
