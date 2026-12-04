import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { webTradingProfile } from "../../../utils/trading-profile";
import { WorkspaceScreen } from "../../diskari";

export const metadata: Metadata = { title: "feed" };

export default async function FeedPage() {
  await requireWorkspaceSession();
  if (webTradingProfile() === "beta") redirect("/replay");
  return <WorkspaceScreen page="feed" />;
}
