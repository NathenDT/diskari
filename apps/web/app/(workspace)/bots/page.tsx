import { requireWorkspaceSession } from "../../../utils/supabase/session";
import { BotList } from "../../bots-screen";

export default async function BotsPage() {
  await requireWorkspaceSession();
  return <BotList />;
}
