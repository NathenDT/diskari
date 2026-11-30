import type { ReactNode } from "react";
import { requireWorkspaceAccount } from "../../utils/supabase/session";
import { Diskari } from "../diskari";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const account = await requireWorkspaceAccount();
  return <Diskari key={account.id} accountId={account.id} email={account.email}>{children}</Diskari>;
}
