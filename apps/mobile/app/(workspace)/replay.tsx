import { useRouter } from "expo-router";
import { useMobileWorkspace } from "../../src/context";
import { HistoricalReplay } from "../../src/historical-replay";
import { PaperBetaScreen } from "../../src/paper-beta";
import { Button, Card, Page } from "../../src/ui";
import { WorkspaceSync } from "../../src/workspace-sync";

export default function ReplayScreen() {
  const { beta } = useMobileWorkspace();
  return beta ? <PaperBetaScreen /> : <HistoricalReplayScreen />;
}

function HistoricalReplayScreen() {
  const { model } = useMobileWorkspace();
  const router = useRouter();
  if (!model.ready) return <Page title="Historical replay" subtitle="Test a saved strategy or compare two revisions on the same quote history">
    <WorkspaceSync />
  </Page>;
  if (!model.bot) return <Page title="Historical replay" subtitle="Test a saved strategy or compare two revisions on the same quote history">
    <Card title="No bot to replay" note="Create a bot and save a revision to run it on historical quotes" icon="flask-outline">
      <Button icon="add" variant="primary" onPress={() => router.push("/bots/new")}>New bot</Button>
    </Card>
  </Page>;
  const id = model.bot.id;
  return <HistoricalReplay key={id} editBot={() => router.navigate({ pathname: "/bots/[id]", params: { id } })} />;
}
