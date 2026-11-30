import type { Metadata } from "next";
import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { WorkspaceScreen } from "../../diskari";

export const metadata: Metadata = { title: "feed" };

export default async function FeedPage() {
  await requireWorkspaceSession();
  return <WorkspaceScreen page="feed" />;
}
