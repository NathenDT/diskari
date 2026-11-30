import type { ReactNode } from "react";
import { requireWorkspaceSession } from "../../utils/supabase/session";
import { Diskari } from "../diskari";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const accountId = await requireWorkspaceSession();
  return <Diskari key={accountId} accountId={accountId}>{children}</Diskari>;
}
