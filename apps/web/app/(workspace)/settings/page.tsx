import type { Metadata } from "next";
import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { WorkspaceScreen } from "../../diskari";

export const metadata: Metadata = { title: "settings" };

export default async function SettingsPage() {
  await requireWorkspaceSession();
  return <WorkspaceScreen page="settings" />;
}
