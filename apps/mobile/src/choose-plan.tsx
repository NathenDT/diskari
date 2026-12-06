import { planFeatures, plans, trialDays, trialEndLabel, type AccountPlan, type PlanChoice } from "@diskari/core";
import { selectAccountPlan } from "@diskari/workspace/account-plan";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useState } from "react";
import { Button, Card, InlineMessage, Label, Page } from "./ui";

export function ChoosePlan({ client, account, onChoice }: {
  client: SupabaseClient; account: AccountPlan; onChoice: (account: AccountPlan) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const expired = Boolean(account.trialEndsAt);
  const requested = plans.find((plan) => plan.id === account.requestedPlan);

  async function choose(choice: PlanChoice) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      onChoice(await selectAccountPlan(client, choice));
    } catch {
      setError("Couldn’t save your plan choice. Try again.");
    } finally {
      setPending(false);
    }
  }

  async function signOut() {
    setPending(true);
    setError("");
    try {
      const { error: cause } = await client.auth.signOut({ scope: "local" });
      if (cause) throw cause;
    } catch {
      setError("Couldn’t sign out. Try again.");
    } finally {
      setPending(false);
    }
  }

  return <Page brand standalone title={expired ? "Your free trial ended" : "Choose a plan"}
    subtitle={expired ? `Your access ended on ${trialEndLabel(account)}. Your saved bots and revisions are still in your account.`
      : `Your ${trialDays}-day trial starts when you select it. You can also register interest in a paid plan.`}>
    {requested && <InlineMessage>Interest saved for the {requested.name}. Billing will open later.</InlineMessage>}
    {error !== "" && <InlineMessage error>{error}</InlineMessage>}
    {plans.map((plan) => <Card key={plan.id} title={plan.name} note={`$${plan.price}`}>
      {planFeatures(plan).map((feature) => <Label key={feature} muted>{feature}</Label>)}
      <Button variant={plan.id === "trial" ? "primary" : "secondary"}
        disabled={pending || (plan.id === "trial" ? expired : plan.id === account.requestedPlan)} onPress={() => void choose(plan.id)}>
        {plan.id === "trial" ? (expired ? "Trial ended" : "Start free trial")
          : plan.id === account.requestedPlan ? "Interest saved" : `Request ${plan.name}`}
      </Button>
    </Card>)}
    <Button onPress={() => void signOut()} disabled={pending}>Sign out</Button>
  </Page>;
}
