import type { Metadata } from "next";
import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { WorkspaceScreen } from "../../diskari";

export const metadata: Metadata = { title: "replay" };

export default async function ReplayPage() {
  await requireWorkspaceSession();
  return <WorkspaceScreen page="replay" />;
}
