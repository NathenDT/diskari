import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { WorkspaceScreen } from "../../diskari";

export default async function ReplayPage() {
  await requireWorkspaceSession();
  return <WorkspaceScreen page="replay" />;
}
