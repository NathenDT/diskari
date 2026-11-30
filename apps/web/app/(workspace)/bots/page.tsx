import type { Metadata } from "next";
import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { BotList } from "../../bots-screen";

export const metadata: Metadata = { title: "bots" };

export default async function BotsPage() {
  await requireWorkspaceSession();
  return <BotList />;
}
