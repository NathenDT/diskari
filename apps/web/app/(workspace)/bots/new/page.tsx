import type { Metadata } from "next";
import { requireWorkspaceSession } from "../../../../utils/supabase/session";
import { BotCreate } from "../../../bots-screen";

export const metadata: Metadata = { title: "new bot" };

export default async function NewBotPage() {
  await requireWorkspaceSession();
  return <BotCreate />;
}
