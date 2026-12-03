import { useRouter } from "expo-router";
import { BotChat } from "../../../src/bot-chat";
import { useMobileWorkspace } from "../../../src/context";
import { Page } from "../../../src/ui";
import { WorkspaceSync } from "../../../src/workspace-sync";

export default function NewBot() {
  const { model } = useMobileWorkspace();
  const router = useRouter();

  function create() {
    const id = model.commitNew();
    if (id) router.replace({ pathname: "/bots/[id]", params: { id } });
  }

  if (!model.ready) return <Page title="New bot"><WorkspaceSync /></Page>;
  return <BotChat creating onSave={create} onReplay={create} />;
}
