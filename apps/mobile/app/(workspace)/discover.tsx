import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { centUnits, conditionLabel, examples, formatMoney } from "@diskari/core";
import { useMobileWorkspace } from "../../src/context";
import { supabase } from "../../src/supabase";
import { WorkspaceSync } from "../../src/workspace-sync";
import { Button, Card, InlineMessage, Label, layout, Page } from "../../src/ui";

export default function Discover() {
  const { model } = useMobileWorkspace();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);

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

  return <Page title="Discover Bots" subtitle="Explore fictional community strategies and try their feedback"
    action={<Button disabled={signingOut || model.syncStatus === "saving"} onPress={signOut}>{signingOut ? "Signing out…" : "Sign out"}</Button>}>
    <WorkspaceSync />
    {signOutError && <InlineMessage error>Couldn’t sign out. Try again.</InlineMessage>}
    {examples.map((example) => {
      const { strategy } = example;
      return <Card key={example.id} title={strategy.name} note={`@${example.creator} · ${example.category}`} icon="compass-outline">
      <Label>{strategy.description}</Label>
      <View style={layout.inset}>
        <Label>{strategy.side.toUpperCase()} position · Match {strategy.entry.match}</Label>
        {strategy.entry.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>)}
      </View>
      <View style={layout.inset}>
        <Label>{strategy.exit ? `Exit · Match ${strategy.exit.match}` : "Exit · Hold to settlement"}</Label>
        {strategy.exit?.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>)}
        <Label muted>{strategy.contracts} contracts per entry · {formatMoney(strategy.maxEntryCostCents * centUnits)} cost cap · {strategy.cooldownMinutes} min cooldown</Label>
      </View>
      <Button icon="git-branch-outline" disabled={!model.ready} onPress={() => { model.fork(example); router.navigate("/bots"); }}>Use this bot</Button>
      <View style={layout.divider}><Label>Sample feedback</Label>
        {example.comments.map((comment) => <View key={comment.id} style={layout.inset}>
          <Label>@{comment.author}</Label><Label muted>{comment.text}</Label>
          <Button variant="text" disabled={!model.ready} onPress={() => { model.fork(example, comment); router.navigate("/bots"); }}>Use as feedback</Button>
        </View>)}</View>
      </Card>;
    })}
  </Page>;
}
