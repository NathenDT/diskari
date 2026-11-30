import { requireWorkspaceSession } from "../../../../utils/supabase/session";
import { BotDetail } from "../../../bots-screen";

export default async function BotPage({ params }: { params: Promise<{ id: string }> }) {
  await requireWorkspaceSession();
  const { id } = await params;
  return <BotDetail id={id} />;
}
