import type { Metadata } from "next";
import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { webTradingProfile } from "../../../utils/trading-profile";
import { WorkspaceScreen } from "../../diskari";

export function generateMetadata(): Metadata {
  return { title: webTradingProfile() === "beta" ? "Paper trading" : "replay" };
}

export default async function ReplayPage() {
  await requireWorkspaceSession();
  return <WorkspaceScreen page="replay" />;
}
