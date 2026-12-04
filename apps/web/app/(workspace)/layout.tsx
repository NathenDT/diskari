import type { ReactNode } from "react";
import { requireWorkspaceAccount } from "../../utils/supabase/session";
import { Diskari } from "../diskari";
import { tradingProfileMatchesDatabase, webTradingProfile } from "../../utils/trading-profile";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const account = await requireWorkspaceAccount();
  if (!await tradingProfileMatchesDatabase()) return <main className="main-content"><h1>Workspace unavailable</h1>
    <p role="alert">The app and database trading profiles must match.</p></main>;
  return <Diskari key={account.id} accountId={account.id} email={account.email} beta={webTradingProfile() === "beta"}>{children}</Diskari>;
}
