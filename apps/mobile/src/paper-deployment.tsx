import { SafeAreaView } from "react-native-safe-area-context";
import { useMemo, useState } from "react";
import { Modal, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  paperActivityLabel, paperPercent, paperReturnChart, paperReturnPercent, paperSignedPercent, paperStatusLabel,
  usePaperDeployment, type WorkspaceModel,
} from "@diskari/workspace";
import { paperTargetUrl } from "./context";
import { supabase } from "./supabase";
import { Button, Card, colors, Field, Label, layout, NativePaperReturnChart } from "./ui";

export function PaperDeployment({ model, onDeploymentChange }: { model: WorkspaceModel; onDeploymentChange: () => void }) {
  const paper = usePaperDeployment(supabase, model, { url: paperTargetUrl, useBearer: true }, onDeploymentChange);
  const [ticker, setTicker] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const chart = useMemo(() => paperReturnChart(paper.activity), [paper.activity]);
  const selectedIndex = paper.runs.findIndex((run) => run.id === paper.selectedRun?.id);
  if (!model.latest) return null;
  if (!paper.loaded) return paper.error ? <Text accessibilityRole="alert" style={styles.error}>{paper.error}</Text> : null;

  const { currentRun, activeRun, savedTarget } = paper;
  const quote = paper.selectedRun?.id === currentRun?.id ? paper.activity[0] : undefined;
  const canStart = !activeRun || activeRun.revision_number !== model.latest.number;
  const status = currentRun
    ? `${paperStatusLabel[currentRun.status]} · Version ${currentRun.revision_number} · ${currentRun.market_ticker ?? currentRun.target.ticker}`
    : undefined;
  return <Card title="Paper trading" note={status} icon="pulse">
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
        {activeRun ? "Deploy latest revision" : "Deploy for paper trading"}
      </Button>}
      {activeRun && <Button onPress={() => void paper.change("stop")} disabled={paper.busy}>Stop paper trading</Button>}
    </View>}
    {paper.error ? <Text accessibilityRole="alert" style={styles.error}>{paper.error}</Text> : null}
    {currentRun && <Button variant="text" onPress={() => { setLogOpen(false); setHistoryOpen(true); }}>Paper activity</Button>}
    <Modal visible={historyOpen} animationType="slide" presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      allowSwipeDismissal onRequestClose={() => setHistoryOpen(false)}>
      <SafeAreaView style={[layout.page, styles.history]}>
        <View style={styles.actions}>
          <Label>Paper activity</Label>
          <Button onPress={() => setHistoryOpen(false)}>Close activity</Button>
        </View>
        <ScrollView contentContainerStyle={styles.log}>
          {paper.selectedRun && <Label muted>Version {paper.selectedRun.revision_number} · {new Date(paper.selectedRun.started_at).toLocaleString()}</Label>}
          {paper.runs.length > 1 && <View style={styles.actions}>
            <Button disabled={selectedIndex <= 0} onPress={() => paper.setHistoryId(paper.runs[selectedIndex - 1]?.id ?? null)}>Newer run</Button>
            <Button disabled={selectedIndex >= paper.runs.length - 1} onPress={() => paper.setHistoryId(paper.runs[selectedIndex + 1]?.id ?? null)}>Older run</Button>
          </View>}
          {paper.moreRuns && <Button disabled={paper.pagingRuns} onPress={() => void paper.loadOlderRuns()}>Load earlier runs</Button>}
          {chart ? <NativePaperReturnChart chart={chart} /> : <Label muted>Waiting for the first observation.</Label>}
          {paper.more && <Button disabled={paper.paging} onPress={() => void paper.loadOlder()}>Load earlier activity</Button>}
          {paper.activity.length > 0 && <Button variant="text" onPress={() => setLogOpen((open) => !open)}>
            {logOpen ? "Hide activity log" : "Show activity log"}
          </Button>}
          {logOpen && paper.activity.map((entry) => <View style={styles.entry} key={entry.sequence}>
            <Label muted>{new Date(entry.observed_at).toLocaleString()}</Label>
            <Label>{entry.market_ticker} · {paperActivityLabel(entry)}</Label>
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
});
