import { workspaceAccess } from "@diskari/core";
import type { ReactNode } from "react";
import { readWebPlan } from "../../utils/supabase/account-plan";
import { requireWorkspaceAccount } from "../../utils/supabase/session";
import { ChoosePlan } from "../choose-plan";
import { Diskari } from "../diskari";
import { SignOutButton } from "../sign-out-button";
import { tradingProfileMatchesDatabase, webTradingProfile } from "../../utils/trading-profile";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const account = await requireWorkspaceAccount();
  const [validProfile, plan] = await Promise.all([tradingProfileMatchesDatabase(), readWebPlan()]);
  if (!validProfile) return <main className="main-content"><h1>Workspace unavailable</h1>
    <p role="alert">The app and database trading profiles must match.</p></main>;
  if (!plan) return <main className="main-content"><h1>Plan unavailable</h1>
    <p role="alert">Couldn’t load your account plan. Refresh to try again.</p>
    <SignOutButton disabled={false} /></main>;
  if (!workspaceAccess(plan)) return <ChoosePlan key={account.id} account={plan} />;
  return <Diskari key={account.id} accountId={account.id} email={account.email} plan={plan} beta={webTradingProfile() === "beta"}>{children}</Diskari>;
}
