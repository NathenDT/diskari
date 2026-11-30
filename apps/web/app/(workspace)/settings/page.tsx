import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { WorkspaceScreen } from "../../diskari";

export default async function SettingsPage() {
  await requireWorkspaceSession();
  return <WorkspaceScreen page="settings" />;
}
