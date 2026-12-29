import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { useRouter } from "expo-router";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  blankImport, csvTemplate, formatMoney, formatUtcInput, importMarket, marketSourceLabel,
  marketSourceShort, maxCsvBytes, type ImportDetails, type Market, type ReplayChartData,
} from "@diskari/core";
import { botKalshiTarget, btc15mBot, localId, replayVersionLabel, useReplaySetup, type RunView } from "@diskari/workspace";
import { useMobileWorkspace } from "./context";
import { ReplayKalshi } from "./replay-kalshi";
import { SeriesReplay } from "./series-replay";
import { Button, Card, Choice, colors, Field, fonts, InlineMessage, Label, layout, NativeReplayChart, Page } from "./ui";

async function shareTemplate() {
  if (Platform.OS === "web") {
    const url = URL.createObjectURL(new Blob([csvTemplate], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "diskari-quotes-template.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  if (!await isAvailableAsync()) throw new Error("File sharing is unavailable on this device.");
  const template = new File(Paths.cache, "diskari-quotes-template.csv");
  await template.write(csvTemplate);
  await shareAsync(template.uri, { mimeType: "text/csv", UTI: "public.comma-separated-values-text" });
}

function ImportForm({ onImport }: { onImport: (market: Market) => void }) {
  const [details, setDetails] = useState<ImportDetails>(blankImport);
  const [asset, setAsset] = useState<{ name: string; text: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const explain = (cause: unknown) => setError(cause instanceof Error ? cause.message : "The file could not be opened.");

  async function pick() {
    setError("");
    setBusy(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, base64: false, type: "*/*" });
      if (result.canceled) return;
      const selected = result.assets[0];
      const cached = Platform.OS === "web" ? null : new File(selected.uri);
      try {
        if ((selected.size ?? selected.file?.size ?? cached?.size ?? 0) > maxCsvBytes) throw new Error("Choose a CSV under 1.5 MB.");
        const text = selected.file ? await selected.file.text() : await cached?.text();
        if (text === undefined) throw new Error("The quote CSV could not be read.");
        setAsset({ name: selected.name, text });
      } finally {
        // DocumentPicker creates an app-owned cache copy on native platforms.
        if (cached) {
          const cacheRoot = Paths.cache.uri.replace(/\/$/, "") + "/";
          if (cached.uri.startsWith(cacheRoot) && cached.exists) cached.delete();
        }
      }
    } catch (cause) {
      explain(cause);
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    if (!asset) return setError("Choose a quote CSV.");
    setError("");
    try {
      onImport(importMarket(localId(), asset.text, details));
    } catch (cause) {
      explain(cause);
    }
  }
  return <View style={[layout.divider, layout.stack]}>
    <Text style={layout.sectionTitle}>Import quote history</Text>
    <Field label="Market label" value={details.label} maxLength={80} onChangeText={(label) => setDetails({ ...details, label })} />
    <Field label="Market close (UTC)" value={details.closeTime} placeholder="2025-03-19T20:00:00" autoCapitalize="none"
      onChangeText={(closeTime) => setDetails({ ...details, closeTime })} />
    <Field label="Settlement time (optional, UTC)" value={details.settlementTime} placeholder="2025-03-19T20:02:00" autoCapitalize="none"
      onChangeText={(settlementTime) => setDetails({ ...details, settlementTime })} />
    <Choice label="Settlement outcome" value={details.outcome} choices={[
      { value: "", label: "Unspecified" }, { value: "yes", label: "YES" }, { value: "no", label: "NO" },
    ]} onChange={(outcome) => setDetails({ ...details, outcome })} />
    <Button icon="document-attach-outline" disabled={busy} onPress={() => { void pick(); }}>{busy ? "Reading quotes…" : "Choose quote CSV"}</Button>
    {asset && <Label muted>{asset.name}</Label>}
    <Label muted>Volume is incremental per quote. Imported quotes stay on this device for the current session.</Label>
    {error ? <InlineMessage error>{error}</InlineMessage> : null}
    <View style={layout.between}>
      <Button icon="download-outline" onPress={() => { void shareTemplate().catch(explain); }}>CSV template</Button>
      <Button variant="primary" disabled={busy} onPress={submit}>Import quotes</Button>
    </View>
  </View>;
}

function Result({ run, chart, original = false }: { run: RunView; chart: ReplayChartData; original?: boolean }) {
  const { result, revision, market } = run;
  const [limit, setLimit] = useState(10);
  return <Card title={`${original ? "Original" : replayVersionLabel(revision.number)} result`} note={`${market.label} · ${marketSourceLabel(market.source)}`}>
    <View>
      <Label muted>Simulated net P&L</Label>
      <Text style={[styles.net, { color: result.netPnl < 0 ? colors.error : colors.accent }]}>{formatMoney(result.netPnl, true)}</Text>
    </View>
    <View style={styles.metrics}>
      <View style={styles.metric}><Label muted>Max drawdown</Label><Text style={styles.figure}>{formatMoney(result.drawdown)}</Text></View>
      <View style={styles.metric}><Label muted>Simulated fills</Label><Text style={styles.figure}>{result.fillCount}</Text></View>
    </View>
    <NativeReplayChart chart={chart} />
    <Label muted>Realized {formatMoney(result.realizedPnl, true)} · Ending equity {formatMoney(result.endingEquity)}</Label>
    {result.openPosition && <InlineMessage>Open at replay end: {result.openPosition.contracts} contracts marked at {result.openPosition.mark / 100}¢. Unrealized P&L {formatMoney(result.openPosition.unrealizedPnl, true)}.</InlineMessage>}
    <View style={layout.divider}><Text style={layout.sectionTitle}>Trade log (UTC)</Text>
      {!result.trades.length && <Label muted>No orders filled in this range.</Label>}
      {result.trades.slice(0, limit).map((trade, index) => <View style={layout.inset} key={index}>
        <Label>{formatUtcInput(trade.time).replace("T", " ")} · {trade.type}</Label>
        <Label muted>{trade.contracts} {trade.side.toUpperCase()} at {trade.price / 100}¢ · Fee {formatMoney(trade.fee)}</Label>
        {trade.realizedPnl !== undefined && <Label>Realized P&L {formatMoney(trade.realizedPnl, true)}</Label>}
      </View>)}
      {result.trades.length > limit && <Button variant="text" onPress={() => setLimit(limit + 10)}>Show more fills</Button>}
    </View>
  </Card>;
}

export function HistoricalReplay({ scoped = false, syntheticMarket, editBot }: {
  scoped?: boolean; syntheticMarket?: Market; editBot: () => void;
}) {
  const { model, imports, addImport } = useMobileWorkspace();
  const router = useRouter();
  const { bot } = model;
  const replay = useReplaySetup(bot, imports, model.record, {
    draft: scoped ? (model.validation.success ? model.validation.data : null) : undefined,
    syntheticMarket,
    selectedVersion: bot && model.replayVersions[bot.id],
    onVersion: bot && ((version) => model.setReplayVersion(bot.id, version)),
  });
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const revealedRun = useRef<string>(null);
  if (!bot) return null;
  const seriesTarget = botKalshiTarget(bot);
  const seriesTicker = seriesTarget?.kind === "series" ? seriesTarget.ticker : "";

  function loadMarket(market: Market) {
    addImport(market);
    replay.selectMarket(market);
    replay.closeTool();
  }

  const revisionChoices = bot.revisions.map((item) => ({ value: item.number, label: replayVersionLabel(item.number) }));
  const comparisonChoices = revisionChoices.filter((item) => item.value !== replay.version);
  const recent = scoped ? model.state.runs.filter((run) => run.botId === bot.id) : model.state.runs;
  const missingSuggestedMarket = scoped && !syntheticMarket && !seriesTarget
    && !replay.available.some((market) => market.id === bot.suggestedMarketId);
  const { originalComparison, originalVersion } = replay;
  const latestRun = replay.results[0];
  const content = <>
    {!scoped && <Button variant="text" icon="arrow-back" onPress={editBot}>Back to bot</Button>}
    {replay.collapsed ? <View style={[layout.panel, layout.between, styles.setupSummary]}>
      <Text style={styles.setupName}>{bot.draft.name || "Untitled strategy"} · {replayVersionLabel(replay.version)}
        {originalComparison ? " vs original" : replay.comparison > 0 && ` vs ${replay.comparison}`}</Text>
      <Button variant="text" expanded={false} onPress={() => {
        replay.edit();
        scrollRef.current?.scrollTo({ y: 0, animated: false });
      }}>Edit setup</Button>
    </View> : <Card title={scoped ? "Quote history" : "Configure replay"}>
      {missingSuggestedMarket && <InlineMessage>This bot’s original quote history is unavailable. Choose a sample, look up a Kalshi market, or import a CSV.</InlineMessage>}
      {!replay.canRun && <View style={layout.inset}>
        <Label muted>{scoped ? "Complete your draft rules to run a replay." : "This bot needs a saved revision."}</Label>
        <Button variant="text" onPress={editBot}>Open strategy editor</Button>
      </View>}
      {!scoped && <Choice label="Bot" value={bot.id} choices={model.state.bots.map((item) => ({ value: item.id, label: item.draft.name || "Untitled strategy" }))} onChange={model.select} />}
      {syntheticMarket ? <Label muted>{syntheticMarket.label} · Settled round · Started {formatUtcInput(syntheticMarket.quotes[0].time).replace("T", " ")} UTC</Label>
        : <Choice label="Historical market" value={replay.market.id}
          choices={replay.available.map((item) => ({ value: item.id, label: `${item.label} (${marketSourceShort(item.source)})` }))}
          onChange={(id) => { const next = replay.available.find((item) => item.id === id); if (next) replay.selectMarket(next); }} />}
      <Choice label="Strategy revision" value={replay.version}
        choices={scoped ? [{ value: 0, label: "Draft" }, ...revisionChoices]
          : revisionChoices.length ? revisionChoices : [{ value: 0, label: "No saved revision" }]}
        onChange={replay.setVersion} />
      {comparisonChoices.length > 0 && <Choice label="Compare with" value={replay.comparison}
        choices={[{ value: 0, label: "Single revision" }, ...comparisonChoices]}
        onChange={replay.setComparison} />}
      <View style={layout.row}>
        <Button variant="text" expanded={replay.advanced} onPress={replay.toggleAdvanced}>Advanced settings</Button>
        {!syntheticMarket && <><Button variant="text" expanded={replay.tool === "csv"} onPress={() => replay.toggleTool("csv")}>Import CSV</Button>
        <Button variant="text" expanded={replay.tool === "kalshi"} onPress={() => replay.toggleTool("kalshi")}>Kalshi lookup</Button></>}
      </View>
      {replay.advanced && <View style={layout.stack}>
        <Field label="From (UTC)" value={replay.settings.from} onChangeText={(value) => replay.updateSetting("from", value)} autoCapitalize="none" />
        <Field label="To (UTC)" value={replay.settings.to} onChangeText={(value) => replay.updateSetting("to", value)} autoCapitalize="none" />
        <Field label="Starting cash (USD)" value={replay.settings.cash} onChangeText={(value) => replay.updateSetting("cash", value)} keyboardType="decimal-pad" />
        <Field label="Simulated fee per contract (USD)" value={replay.settings.fee} onChangeText={(value) => replay.updateSetting("fee", value)} keyboardType="decimal-pad" />
      </View>}
      {replay.error !== "" && <InlineMessage error>{replay.error}</InlineMessage>}
      <Button icon="play-outline" variant="primary" disabled={!model.ready || !replay.canRun} onPress={replay.run}>
        {replay.comparison ? "Compare revisions" : "Run replay"}
      </Button>
      {originalVersion !== undefined && <>
        <Button disabled={!model.ready} onPress={replay.runOriginal}>Compare with original</Button>
        {replay.version === 0 && <Label muted>Uses saved {replayVersionLabel(originalVersion).toLowerCase()}.</Label>}
      </>}
      {replay.tool === "csv" && <ImportForm onImport={loadMarket} />}
      {replay.tool === "kalshi" && <ReplayKalshi key={seriesTicker} preset={seriesTicker}
        showSignal={bot.id === btc15mBot.id} onLoad={loadMarket} />}
    </Card>}
    {!syntheticMarket && <SeriesReplay key={bot.id} ready={model.ready} setup={replay.seriesSetup} />}
    {latestRun && <View key={latestRun.primary.id} style={layout.stack}
      onLayout={({ nativeEvent }) => {
        if (revealedRun.current === latestRun.primary.id) return;
        revealedRun.current = latestRun.primary.id;
        const top = nativeEvent.layout.y;
        if (top > 240) scrollRef.current?.scrollTo({ y: top - 12, animated: false });
        else scrollRef.current?.scrollTo({ y: 0, animated: false });
        AccessibilityInfo.announceForAccessibility?.(replay.results.length === 2
          ? "Replay comparison ready" : `${replayVersionLabel(latestRun.revision.number)} result ready`);
      }}>
      {replay.previousResult && <InlineMessage>{originalComparison
        ? "This comparison is out of date. Compare with original again to update it."
        : "Showing the previous replay. Run the current setup to update these results."}</InlineMessage>}
      {originalComparison && <Card title={`${replayVersionLabel(latestRun.revision.number)} vs original`}
        note={`Original ${originalComparison.source.name} by @${originalComparison.source.creator}`}>
        <Label muted>{latestRun.market.label} · {marketSourceLabel(latestRun.market.source)}</Label>
        <Label muted>{formatUtcInput(latestRun.primary.from).replace("T", " ")} – {formatUtcInput(latestRun.primary.to).replace("T", " ")} UTC</Label>
        <Label muted>{formatMoney(latestRun.primary.cash)} starting cash · {formatMoney(latestRun.primary.fee)} fee per contract fill</Label>
        <Text style={layout.sectionTitle}>Strategy changes</Text>
        {originalComparison.changes.length === 0 ? <Label muted>No strategy changes.</Label>
          : originalComparison.changes.map(({ label, before, after }) => <View key={label} style={layout.inset}>
            <Label>{label}</Label>
            <Label muted>Original · {before || "—"}</Label>
            <Label>{replayVersionLabel(latestRun.revision.number)} · {after || "—"}</Label>
          </View>)}
        {!syntheticMarket && !replay.previousResult && <Button icon="paper-plane-outline" onPress={() => {
          const share = replay.shareComparison();
          if (!share) return;
          const id = localId();
          model.setComparisonShare({ ...share, id });
          router.navigate({ pathname: "/feed", params: { comparison: id } });
        }}>Share tested revision</Button>}
      </Card>}
      {replay.results.length === 2 && <InlineMessage>
        {replayVersionLabel(latestRun.revision.number)} minus {originalComparison ? "original" : `version ${replay.results[1].revision.number}`} in simulated net P&L · {formatMoney(latestRun.result.netPnl - replay.results[1].result.netPnl, true)}
      </InlineMessage>}
      {replay.results.map((item, index) => <Result run={item} chart={replay.charts[index]} key={item.primary.id}
        original={Boolean(originalComparison) && index === 1} />)}
    </View>}
    {recent.length > 0 && <Card title="Recent replays" icon="time-outline" note="Summary results saved on this device">
      {recent.slice(0, 12).map((item) => <View key={item.id} style={layout.inset}>
        <View style={layout.between}><Label>{item.strategyName} · {replayVersionLabel(item.revision)}</Label><Label>{formatMoney(item.netPnl, true)}</Label></View>
        <Label muted>{item.market} · {marketSourceLabel(item.source)}</Label>
      </View>)}
    </Card>}
  </>;
  return scoped ? <View style={layout.stack}>{content}</View>
    : <Page scrollRef={scrollRef} title="Historical replay"
      subtitle="Test a saved strategy or compare two revisions on the same quote history">{content}</Page>;
}

const styles = StyleSheet.create({
  setupSummary: { paddingHorizontal: 12 },
  setupName: { flex: 1, minWidth: 0, color: colors.ink, fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  net: { fontFamily: fonts.heading, fontSize: 36, lineHeight: 44, fontVariant: ["tabular-nums"] },
  metrics: { flexDirection: "row", gap: 12 },
  metric: { flex: 1, minWidth: 0 },
  figure: { color: colors.ink, fontFamily: fonts.heading, fontSize: 22, lineHeight: 28, fontVariant: ["tabular-nums"] },
});
