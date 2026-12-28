import { useLocalSearchParams, usePathname, useRouter } from "expo-router";
import { useEffect } from "react";
import { BotChat } from "../../../src/bot-chat";
import { BotShare } from "../../../src/bot-share";
import { BotHosting } from "../../../src/bot-hosting";
import { useMobileWorkspace } from "../../../src/context";
import { DeleteBot } from "../../../src/delete-bot";
import { PaperDeployment } from "../../../src/paper-deployment";
import { BetaEnrollment } from "../../../src/paper-beta";
import { Button, Card, Page } from "../../../src/ui";
import { WorkspaceSync } from "../../../src/workspace-sync";

export default function BotDetail() {
  const { id, postId, replyId } = useLocalSearchParams<{ id: string; postId?: string; replyId?: string }>();
  const pathname = usePathname();
  const router = useRouter();
  const { model, hosting, beta } = useMobileWorkspace();
  const bot = model.state.bots.find((item) => item.id === id);
  const active = pathname === `/bots/${id}`;

  useEffect(() => {
    if (active && model.ready && bot) model.select(bot.id);
  }, [active, bot, model]);

  if (!model.ready) return <Page><WorkspaceSync /></Page>;
  if (!bot) return <Page title="My bots">
    <Card title="This bot is not in your account." note="The link may be out of date." icon="options-outline">
      <Button onPress={() => router.dismissTo("/bots")}>Back to bots</Button>
    </Card>
  </Page>;
  if (model.subject?.id !== bot.id) return null;

  const suggestion = !beta && typeof postId === "string" && typeof replyId === "string" ? { postId, replyId } : undefined;
  return <BotChat key={JSON.stringify([id, suggestion])} suggestion={suggestion} onSave={() => model.save()}
    hosting={!beta && <BotHosting status={hosting.status(bot.id)} />}
    paper={active && (beta ? <BetaEnrollment /> : <PaperDeployment model={model} onDeploymentChange={hosting.refresh} />)}
    toolbar={<>{!beta && <BotShare bot={bot} />}<DeleteBot id={bot.id} name={bot.draft.name.trim() || "Untitled strategy"} onDeleted={() => router.dismissTo("/bots")} /></>} />;
}
