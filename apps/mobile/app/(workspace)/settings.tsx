import { useState } from "react";
import { useMobileWorkspace } from "../../src/context";
import { KalshiKeys } from "../../src/kalshi-keys";
import { useSession } from "../../src/session";
import { supabase } from "../../src/supabase";
import { Button, Card, InlineMessage, Label, Page } from "../../src/ui";
import { WorkspaceSync } from "../../src/workspace-sync";

export default function Settings() {
  const { model, beta, plan } = useMobileWorkspace();
  const { session } = useSession();
  const email = session?.user.email;
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState(false);

  async function signOut() {
    if (!supabase || signingOut) return;
    setSigningOut(true);
    setError(false);
    try {
      const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
      setError(Boolean(signOutError));
    } catch {
      setError(true);
    } finally {
      setSigningOut(false);
    }
  }

  return <Page title="Settings" subtitle="Manage your account">
    <WorkspaceSync />
    <Card title="Account" note={email ? `Signed in as ${email}` : "Signed in"} icon="person-outline">
      <Label>{trialStatus(plan)}</Label>
      {plan.trialEndsAt && <Label muted>Trial ends {trialEndLabel(plan)}</Label>}
      {error && <InlineMessage error>Couldn’t sign out. Try again.</InlineMessage>}
      <Button icon="log-out-outline" disabled={signingOut || model.syncStatus === "saving"} onPress={signOut}>
        {signingOut ? "Signing out…" : "Sign out"}
      </Button>
    </Card>
    {!beta && <KalshiKeys />}
  </Page>;
}
import { trialEndLabel, trialStatus } from "@diskari/core";
