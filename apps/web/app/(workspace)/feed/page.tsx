import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { WorkspaceScreen } from "../../diskari";

export default async function FeedPage() {
  await requireWorkspaceSession();
  return <WorkspaceScreen page="feed" />;
}
