import { betaMarketLabel, betaStartingCash, formatMoney } from "@diskari/core";
import { betaCountdown, betaFillCopy, betaRoundLabel, betaTime, useBetaEnrollment, useBetaFills, type BetaRun } from "@diskari/workspace";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useMobileWorkspace } from "./context";
import { supabase } from "./supabase";
import { Button, Card, Choice, InlineMessage, Label, layout, Metric, Page } from "./ui";

export function BetaEnrollment() {
  const { model, betaPaper } = useMobileWorkspace();
  const router = useRouter();
  const [activityOpen, setActivityOpen] = useState(false);
  const form = useBetaEnrollment(betaPaper, model, () => setActivityOpen(true));
  const { current, view } = betaPaper;
  return <Card title="Paper trading" icon="pulse-outline"
    note={`${model.latest ? `Saved version ${model.latest.number} · ` : ""}${betaMarketLabel}`}>
    {current ? <>
      <Label>{current.strategy.name} · Version {current.revision_number} {current.outcome ? "finished" : "is entered"} in this round.</Label>
      <Button onPress={() => router.navigate("/replay")}>View round</Button>
    </> : !model.latest || model.dirty ? <Label muted>Save a strategy revision to run it.</Label>
      : betaPaper.error ? <InlineMessage error>{betaPaper.error}</InlineMessage>
      : !view ? <Label muted>Syncing the market clock…</Label>
      : !view.canJoin ? <Label muted>The next round opens at {betaTime(view.nextOpen)}.</Label>
      : !form.pending && <Button variant="primary" onPress={form.begin} disabled={!form.ready}>Run strategy</Button>}
    {form.pending && <>
      <Label>Run version {form.pending.revision} in the {betaRoundLabel(form.pending.round)} round on the {betaMarketLabel.toLowerCase()} with {formatMoney(betaStartingCash)} in simulated cash?</Label>
      <View style={layout.row}>
        <Button variant="primary" disabled={betaPaper.starting} onPress={() => void form.confirm()}>
          {betaPaper.starting ? "Starting…" : "Confirm run"}
        </Button>
        <Button disabled={betaPaper.starting} onPress={form.cancel}>Cancel</Button>
      </View>
    </>}
    {form.error ? <InlineMessage error>{form.error}</InlineMessage> : null}
    <Button variant="text" expanded={activityOpen} onPress={() => setActivityOpen((open) => !open)}>
      {activityOpen ? "Hide paper activity" : "Paper activity"}
    </Button>
    {activityOpen && <BetaHistory botId={model.subject?.id} />}
  </Card>;
}

export function PaperBetaScreen() {
  const { betaPaper: paper } = useMobileWorkspace();
  const router = useRouter();
  const { view, current } = paper;

  return <Page title="Paper trading" subtitle="Run one strategy each round with simulated cash">
    <Card title={betaMarketLabel} icon="pulse-outline">
      {paper.error ? <InlineMessage error>{paper.error}</InlineMessage> : null}
      {view ? <>
        <Label muted>{betaRoundLabel(view.round)} round · {betaCountdown(view)}</Label>
        <View style={layout.metrics}>
          <Metric name="YES bid / ask" value={`${formatMoney(view.yes.bid)} / ${formatMoney(view.yes.ask)}`} />
          <Metric name="NO bid / ask" value={`${formatMoney(view.no.bid)} / ${formatMoney(view.no.ask)}`} />
          <Metric name="Simulated cash" value={formatMoney(current?.cash ?? betaStartingCash)} />
        </View>
        {view.outcome && <Label>Market settled {view.outcome.toUpperCase()}.</Label>}
        {!view.canJoin && <Label>The next round opens at {betaTime(view.nextOpen)}.</Label>}
        {!current && view.canJoin && <View style={layout.row}>
          <Button variant="primary" icon="add" onPress={() => router.push("/bots/new")}>New bot</Button>
          <Button onPress={() => router.navigate("/bots")}>Choose a bot</Button>
        </View>}
      </> : !paper.error && <Label muted>Syncing the market clock…</Label>}
    </Card>
    <Card title="Run history" icon="time-outline"><BetaHistory /></Card>
  </Page>;
}

function BetaHistory({ botId }: { botId?: string }) {
  const { betaPaper: paper } = useMobileWorkspace();
  const [selectedId, setSelectedId] = useState("");
  const [historyError, setHistoryError] = useState("");
  const runs = botId ? paper.runs.filter((run) => run.bot_id === botId) : paper.runs;
  const selected = runs.find((run) => run.id === selectedId) ?? runs[0];
  return <View style={layout.stack}>
    {runs.length > 1 && <Choice label="Round" value={selectedId} onChange={setSelectedId}
      choices={[{ value: "", label: "Most recent run" }, ...runs.map((run) => ({
        value: run.id, label: `${betaRoundLabel(run.round)} · Version ${run.revision_number}`,
      }))]} />}
    {selected ? <RunDetails key={selected.id} run={selected} />
      : <Label muted>{paper.error || (paper.view ? "No runs yet." : "Loading run history…")}</Label>}
    {paper.error && <Button onPress={paper.refreshNow}>Retry paper activity</Button>}
    {paper.more && <Button disabled={paper.paging} onPress={() => {
      setHistoryError("");
      void paper.loadOlder().catch(() => setHistoryError("Couldn’t load earlier runs."));
    }}>Load earlier runs</Button>}
    {historyError ? <InlineMessage error>{historyError}</InlineMessage> : null}
  </View>;
}

function RunDetails({ run }: { run: BetaRun }) {
  const { fills, error } = useBetaFills(supabase, run.id, Boolean(run.outcome));
  return <>
    <Label>{run.strategy.name} · Version {run.revision_number}</Label>
    <Label muted>{betaRoundLabel(run.round)} round</Label>
    {run.outcome ? <Label>Settled {run.outcome.toUpperCase()} · Final cash {formatMoney(run.cash)} · Net P&amp;L {formatMoney(run.cash - betaStartingCash, true)}</Label>
      : <Label>Simulated cash {formatMoney(run.cash)} · Awaiting settlement</Label>}
    {error ? <InlineMessage error>{error}</InlineMessage> : null}
    {fills === null ? !error && <Label muted>Loading fills…</Label>
      : fills.length === 0 ? <Label muted>{run.outcome ? "No trades filled in this round." : "No fills yet."}</Label>
      : fills.map((fill) => {
        const item = betaFillCopy(fill);
        return <View style={layout.inset} key={fill.tick}>
          <Label>{item.title}</Label>
          <Label muted>{item.time} · {item.balance}</Label>
          {item.rule && <Label>{item.rule}</Label>}
          {item.conditions.map((condition, index) => <Label key={index} muted>{condition}</Label>)}
        </View>;
      })}
  </>;
}
