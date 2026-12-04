import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { webTradingProfile } from "../../../utils/trading-profile";
import { WorkspaceScreen } from "../../diskari";

export const metadata: Metadata = { title: "feed" };

export default async function FeedPage({ searchParams }: { searchParams?: Promise<{ bot?: string | string[] }> } = {}) {
  await requireWorkspaceSession();
  if (webTradingProfile() === "beta") redirect("/replay");
  const { bot } = await searchParams ?? {};
  const shareBot = typeof bot === "string" ? bot : undefined;
  return <WorkspaceScreen key={shareBot} page="feed" shareBot={shareBot} />;
}
