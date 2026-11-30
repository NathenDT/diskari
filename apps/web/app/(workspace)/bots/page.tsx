import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { WorkspaceScreen } from "../../diskari";

export default async function BotsPage() {
  await requireWorkspaceSession();
  return <WorkspaceScreen page="bots" />;
}
