import { SafeAreaView } from "react-native-safe-area-context";
import { useMemo, useState } from "react";
import { Modal, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  paperActivityLabel, paperPercent, paperReturnChart, paperReturnPercent, paperSignedPercent, paperStatusLabel,
  usePaperDeployment, type WorkspaceModel,
} from "@diskari/workspace";
import { BotSheet } from "./bot-sheet";
import { paperTargetUrl, useMobileWorkspace } from "./context";
import { supabase } from "./supabase";
import { Button, Card, colors, Field, InlineMessage, Label, layout, NativePaperReturnChart } from "./ui";

export function PaperDeployment({ model, onDeploymentChange }: { model: WorkspaceModel; onDeploymentChange: () => void }) {
  const paper = usePaperDeployment(supabase, model, { url: paperTargetUrl, useBearer: true }, onDeploymentChange);
  const [ticker, setTicker] = useState("");
  const [stopRun, setStopRun] = useState<string>();
  const [stopped, setStopped] = useState(false);
  const { hosting } = useMobileWorkspace();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const chart = useMemo(() => paperReturnChart(paper.activity), [paper.activity]);
  const selectedIndex = paper.runs.findIndex((run) => run.id === paper.selectedRun?.id);
  if (!model.latest) return <Card title="Paper trading" icon="pulse">
    <Label muted>Save a strategy revision to deploy this bot.</Label>
  </Card>;
  if (!paper.loaded) return <Card title="Paper trading" icon="pulse"
    note={`Saved version ${model.latest.number} · ${paper.savedTarget?.ticker ?? "Choose a Kalshi target"}`}>
    {paper.error ? <>
      <InlineMessage error>{paper.error}</InlineMessage>
      <Button onPress={paper.retryHistory}>Retry paper activity</Button>
    </> : <Label muted>Loading paper runs…</Label>}
  </Card>;

  const { currentRun, activeRun, savedTarget } = paper;
  const quote = paper.selectedRun?.id === currentRun?.id ? paper.activity[0] : undefined;
  const canStart = !activeRun || activeRun.revision_number !== model.latest.number;
  const status = currentRun
    ? `${activeRun ? paperStatusLabel[currentRun.status] : "Not deployed"} · Version ${currentRun.revision_number} · ${currentRun.market_ticker ?? currentRun.target.ticker}`
    : "Not deployed";
  return <Card title="Paper trading" note={status} icon="pulse">
    <Label muted>Saved version {model.latest.number} · {savedTarget ? `${savedTarget.title} (${savedTarget.ticker})` : "Choose a Kalshi target"}</Label>
    {model.dirty && <Label muted>Save your draft to include its changes in a paper run.</Label>}
    {hosting.deployedCount !== undefined && <Label muted>{hosting.deployedCount} deployed</Label>}
    {quote && <View style={styles.actions}>
      <Label>{quote.market_side.toUpperCase()} price {paperPercent(quote.market_percent)}</Label>
      {quote.move_points !== null && <Label>Move {paperSignedPercent(quote.move_points, " pp")}</Label>}
      <Label>Bot return {paperReturnPercent(quote.return_percent)}</Label>
    </View>}
    {(paper.confirming || paper.firstPrompt) && <>
      <Label>{savedTarget
        ? `Deploy version ${model.latest.number} for paper trading on ${savedTarget.title}?`
        : "Deploy this bot for paper trading?"}</Label>
      {paper.confirming && !savedTarget && <Field label="Kalshi market or series ticker" value={ticker}
        onChangeText={setTicker} autoCapitalize="characters" maxLength={80} />}
      <View style={styles.actions}>
        {paper.confirming && !savedTarget
          ? <Button variant="primary" disabled={!ticker.trim() || paper.busy || model.syncStatus !== "saved"}
            onPress={() => void paper.chooseMarket(ticker)}>Save market</Button>
          : <Button variant="primary" disabled={savedTarget ? !paper.canDeploy : paper.busy}
            onPress={() => savedTarget ? void paper.change("deploy") : paper.begin()}>Deploy for paper trading</Button>}
        <Button onPress={paper.dismiss} disabled={paper.busy}>Not now</Button>
      </View>
    </>}
    {((canStart && !paper.confirming && !paper.firstPrompt) || activeRun) && <View style={styles.actions}>
      {canStart && !paper.confirming && !paper.firstPrompt && <Button variant="primary" onPress={paper.begin} disabled={paper.busy}>
        {activeRun ? "Deploy latest revision" : currentRun ? "Deploy again" : "Deploy for paper trading"}
      </Button>}
      {activeRun && <Button onPress={() => { setStopped(false); setStopRun(activeRun.id); }} disabled={paper.busy}>Undeploy</Button>}
    </View>}
    {stopRun && <BotSheet title="Undeploy this bot?" onClose={() => { if (!paper.busy) setStopRun(undefined); }}>
      <Label>Paper trading will stop. Your strategy and run history will be kept.</Label>
      {paper.error && <Text accessibilityRole="alert" style={styles.error}>{paper.error}</Text>}
      {activeRun && activeRun.id !== stopRun && <InlineMessage error>The deployed run changed. Cancel and review the current run.</InlineMessage>}
      <Button variant="danger" disabled={paper.busy || activeRun?.id !== stopRun}
        onPress={() => void paper.change("stop", stopRun).then((success) => {
          if (success) { setStopRun(undefined); setStopped(true); }
        })}>{paper.busy ? "Undeploying…" : "Undeploy bot"}</Button>
      <Button disabled={paper.busy} onPress={() => setStopRun(undefined)}>Cancel</Button>
    </BotSheet>}
    {stopped && !activeRun && <Text accessibilityLiveRegion="polite" style={styles.success}>Bot undeployed.</Text>}
    {paper.error && !stopRun ? <Text accessibilityRole="alert" style={styles.error}>{paper.error}</Text> : null}
    {paper.historyError && <Button onPress={paper.retryHistory}>Retry paper activity</Button>}
    {!currentRun && !paper.historyError && <Label muted>No paper runs for this bot yet.</Label>}
    {currentRun && <Button variant="text" onPress={() => { setLogOpen(false); setHistoryOpen(true); }}>Paper activity</Button>}
    <Modal visible={historyOpen} animationType="slide" presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      allowSwipeDismissal onRequestClose={() => setHistoryOpen(false)}>
      <SafeAreaView style={[layout.page, styles.history]}>
        <View style={styles.actions}>
          <Label>Paper activity</Label>
          <Button onPress={() => setHistoryOpen(false)}>Close activity</Button>
        </View>
        <ScrollView contentContainerStyle={styles.log}>
          {paper.selectedRun && <Label muted>Version {paper.selectedRun.revision_number} · {paper.selectedRun.target.ticker} · {new Date(paper.selectedRun.started_at).toLocaleString()}</Label>}
          {paper.historyError && <>
            <InlineMessage error>{paper.historyError}</InlineMessage>
            <Button onPress={paper.retryHistory}>Retry paper activity</Button>
          </>}
          {paper.runs.length > 1 && <View style={styles.actions}>
            <Button disabled={selectedIndex <= 0} onPress={() => paper.setHistoryId(paper.runs[selectedIndex - 1]?.id ?? null)}>Newer run</Button>
            <Button disabled={selectedIndex >= paper.runs.length - 1} onPress={() => paper.setHistoryId(paper.runs[selectedIndex + 1]?.id ?? null)}>Older run</Button>
          </View>}
          {paper.moreRuns && <Button disabled={paper.pagingRuns} onPress={() => void paper.loadOlderRuns()}>Load earlier runs</Button>}
          {paper.selectedRun?.status === "stopped" && <Label muted>Run ended</Label>}
          {chart ? <NativePaperReturnChart chart={chart} /> : <Label muted>Waiting for the first observation.</Label>}
          {paper.more && <Button disabled={paper.paging} onPress={() => void paper.loadOlder()}>Load earlier activity</Button>}
          {paper.activity.length > 0 && <Button variant="text" onPress={() => setLogOpen((open) => !open)}>
            {logOpen ? "Hide activity log" : "Show activity log"}
          </Button>}
          {logOpen && paper.activity.map((entry) => <View style={styles.entry} key={entry.sequence}>
            <Label muted>{new Date(entry.observed_at).toLocaleString()}</Label>
            <Label>{entry.market_ticker} · {paperActivityLabel(entry)}</Label>
            {entry.trade?.trigger?.rationale ? <Label muted>{entry.trade.trigger.rationale}</Label> : null}
            <Label>{entry.market_side.toUpperCase()} {paperPercent(entry.market_percent)}
              {entry.move_points !== null && ` (${paperSignedPercent(entry.move_points, " pp")})`} · Return {paperReturnPercent(entry.return_percent)}</Label>
          </View>)}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </Card>;
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  history: { padding: 20, gap: 12 },
  log: { gap: 8 },
  entry: { gap: 3, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.line },
  error: { color: colors.error },
  success: { color: colors.accent },
});
