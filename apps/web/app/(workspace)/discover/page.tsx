import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { WorkspaceScreen } from "../../diskari";

export default async function DiscoverPage() {
  await requireWorkspaceSession();
  return <WorkspaceScreen page="discover" />;
}
