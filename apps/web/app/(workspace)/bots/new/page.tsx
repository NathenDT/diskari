import { requireWorkspaceSession } from "../../../../utils/supabase/session";
import { BotCreate } from "../../../bots-screen";

export default async function NewBotPage() {
  await requireWorkspaceSession();
  return <BotCreate />;
}
