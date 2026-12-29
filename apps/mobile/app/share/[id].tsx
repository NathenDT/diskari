import { describeFeedFollowUp, parseFeedPostId, strategyFields, type PublicFeedPreview } from "@diskari/core";
import { readPublicFeedPreview } from "@diskari/workspace/public-preview";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { AuthScreen } from "../../src/auth-screen";
import { SessionLoading, useSession } from "../../src/session";
import { supabase } from "../../src/supabase";
import { mobileTradingProfile } from "../../src/trading-profile";
import { Button, InlineMessage, Label, layout, Page, PaperReturnMini } from "../../src/ui";

type PreviewState = { status: "loading" | "unavailable" | "error" } | { status: "ready"; post: PublicFeedPreview };

export default function SharedBot() {
  const { id, confirmation } = useLocalSearchParams<{ id?: string; confirmation?: string }>();
  const { session, loading } = useSession();
  const postId = parseFeedPostId(id);
  if (loading) return <SessionLoading />;
  return <SharedBotPreview key={JSON.stringify([postId, session?.user.id, confirmation])}
    postId={postId} signedIn={Boolean(session)} confirmationFailed={confirmation === "failed"} />;
}

function SharedBotPreview({ postId, signedIn, confirmationFailed }: {
  postId?: string; signedIn: boolean; confirmationFailed: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"sign-in" | "sign-up" | null>(confirmationFailed ? "sign-in" : null);
  const [state, setState] = useState<PreviewState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useFocusEffect(useCallback(() => {
    if (!postId || !supabase || mobileTradingProfile() === "beta") {
      setState({ status: "unavailable" });
      return;
    }
    const request = new AbortController();
    setState({ status: "loading" });
    const timeout = setTimeout(() => {
      request.abort();
      setState({ status: "error" });
    }, 5000);
    void readPublicFeedPreview(supabase, postId, request.signal).then(
      (post) => {
        clearTimeout(timeout);
        if (!request.signal.aborted) setState(post ? { status: "ready", post } : { status: "unavailable" });
      },
      () => {
        clearTimeout(timeout);
        if (!request.signal.aborted) setState({ status: "error" });
      },
    );
    return () => {
      clearTimeout(timeout);
      request.abort();
    };
  }, [postId, attempt]));

  if (state.status !== "ready") return <Page brand standalone>
    {state.status === "loading" && <Label muted>Loading shared bot…</Label>}
    {state.status === "unavailable" && <Label>Shared bot unavailable.</Label>}
    {state.status === "error" && <>
      <InlineMessage error>Diskari couldn’t load the shared bot.</InlineMessage>
      <Button onPress={() => setAttempt((value) => value + 1)}>Retry</Button>
    </>}
    {state.status !== "loading" && <Button variant="text" onPress={() => router.dismissTo("/")}>Back to Diskari</Button>}
  </Page>;

  const { post } = state;
  if (mode && !signedIn) return <AuthScreen key={mode} mode={mode} confirmationFailed={confirmationFailed && mode === "sign-in"}
    preview={{ postId: post.id, switchMode: () => setMode(mode === "sign-in" ? "sign-up" : "sign-in"),
      goBack: () => setMode(null) }} />;

  const followUp = post.followUp && describeFeedFollowUp(post.followUp, post.strategy);
  return <Page brand standalone title={post.strategy.name}
    subtitle={`Published by ${post.authorName}${post.revisionNumber ? ` · Revision ${post.revisionNumber}` : ""}`}>
    {followUp && <Label muted>{followUp.credit}</Label>}
    {post.body ? <Label>{post.body}</Label> : null}
    <Button variant="primary" onPress={() => {
      if (signedIn) router.push({ pathname: "/feed", params: { post: post.id } });
      else setMode("sign-in");
    }}>Use this bot</Button>
    <View style={[layout.panel, layout.stack, styles.section]}>
      <Text accessibilityRole="header" style={layout.sectionTitle}>Published rules</Text>
      {post.strategy.description ? <Label>{post.strategy.description}</Label> : null}
      {post.kalshiTarget && <Label muted>{post.kalshiTarget.title} · {post.kalshiTarget.ticker}</Label>}
      {strategyFields(post.strategy).slice(2).map(({ label, value }) => <View key={label}>
        <Label muted>{label}</Label><Label>{value}</Label>
      </View>)}
    </View>
    {post.paperReturn && <View style={[layout.panel, layout.stack, styles.section]}>
      <Text accessibilityRole="header" style={layout.sectionTitle}>Shared paper returns</Text>
      <PaperReturnMini snapshot={post.paperReturn} wide />
    </View>}
    {followUp?.evidence && <View style={[layout.panel, layout.stack, styles.section]}>
      <Text accessibilityRole="header" style={layout.sectionTitle}>Historical replay comparison</Text>
      <Label muted>{followUp.evidence.dataset}</Label>
      <Label muted>{followUp.evidence.dates}</Label>
      <Label muted>{followUp.evidence.assumptions}</Label>
      <Label>Original · {followUp.evidence.original}</Label>
      <Label>Tested revision · {followUp.evidence.tested}</Label>
    </View>}
  </Page>;
}

const styles = StyleSheet.create({
  section: { padding: 16 },
});
