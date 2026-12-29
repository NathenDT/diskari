import type { Metadata } from "next";
import { requireWorkspaceSession } from "../../../../utils/supabase/session";
import { BotDetail } from "../../../bots-screen";

export const metadata: Metadata = { title: "bot" };

export default async function BotPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams?: Promise<{ postId?: string | string[]; replyId?: string | string[] }>;
}) {
  await requireWorkspaceSession();
  const { id } = await params;
  const { postId, replyId } = await searchParams ?? {};
  const suggestion = typeof postId === "string" && typeof replyId === "string" ? { postId, replyId } : undefined;
  return <BotDetail id={id} suggestion={suggestion} />;
}
