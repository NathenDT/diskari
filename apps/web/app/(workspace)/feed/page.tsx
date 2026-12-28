import type { Metadata } from "next";
import { parseFeedPostId } from "@diskari/core";
import { redirect } from "next/navigation";
import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { webTradingProfile } from "../../../utils/trading-profile";
import { WorkspaceScreen } from "../../diskari";

export const metadata: Metadata = { title: "feed" };

export default async function FeedPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  await requireWorkspaceSession();
  if (webTradingProfile() === "beta") redirect("/replay");
  const { bot, comparison, post } = await searchParams ?? {};
  const shareBot = typeof bot === "string" ? bot : undefined;
  const comparisonId = typeof comparison === "string" ? comparison : undefined;
  const postId = parseFeedPostId(post);
  return <WorkspaceScreen key={JSON.stringify([shareBot, comparisonId, postId])} page="feed"
    shareBot={shareBot} comparisonId={comparisonId} postId={postId} />;
}
