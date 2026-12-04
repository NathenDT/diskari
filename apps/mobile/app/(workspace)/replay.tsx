import { useLocalSearchParams, useRouter } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { useRef, useState, type ComponentRef } from "react";
import { Platform, ScrollView, Text, View } from "react-native";
import {
  blankImport, csvTemplate, formatMoney, formatUtcInput, importMarket, marketRange, marketSourceLabel,
  marketSourceShort, markets, maxCsvBytes, type ImportDetails, type Market,
} from "@diskari/core";
import { defaultReplay, executeRun, localId, replayInput, type RunView } from "@diskari/workspace";
import { useMobileWorkspace } from "../../src/context";
import { PaperBetaScreen } from "../../src/paper-beta";
import { WorkspaceSync } from "../../src/workspace-sync";
import { Button, Card, Choice, colors, Field, InlineMessage, Label, layout, Metric, NativeChart, Page } from "../../src/ui";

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

function Result({ run }: { run: RunView }) {
  const { result, revision, market } = run;
  const [limit, setLimit] = useState(10);
  return <Card title={`Version ${revision.number} result`} note={`${market.label} · ${marketSourceLabel(market.source)}`} icon="bar-chart-outline">
    <View style={layout.metrics}>
      <Metric name="Simulated P&L" value={formatMoney(result.netPnl, true)} tint={result.netPnl < 0 ? colors.error : colors.accent} />
      <Metric name="Max drawdown" value={formatMoney(result.drawdown)} />
      <Metric name="Simulated fills" value={String(result.fillCount)} />
    </View>
    <NativeChart points={result.equity} />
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

function Replay() {
  const { model, imports, addImport } = useMobileWorkspace();
  const router = useRouter();
  const { bot } = model;
  const available = [...markets, ...imports];
  const [marketId, setMarketId] = useState(bot?.suggestedMarketId ?? markets[0].id);
  const market = available.find((item) => item.id === marketId) ?? markets[0];
  const range = marketRange(market);
  const [from, setFrom] = useState(formatUtcInput(range.from));
  const [to, setTo] = useState(formatUtcInput(range.to));
  const [selectedVersion, setVersion] = useState<number>();
  const [comparison, setComparison] = useState(0);
  const [cash, setCash] = useState(defaultReplay.cash);
  const [fee, setFee] = useState(defaultReplay.fee);
  const [showImport, setShowImport] = useState(false);
  const [results, setResults] = useState<RunView[]>([]);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const revealedRun = useRef<string>(null);
  const [error, setError] = useState("");
  if (!bot) return null;
  const latest = bot.revisions.at(-1);
  const version = bot.revisions.find((item) => item.number === selectedVersion)?.number ?? latest?.number ?? 0;

  function selectMarket(next: Market) {
    const selectedRange = marketRange(next);
    setMarketId(next.id);
    setFrom(formatUtcInput(selectedRange.from));
    setTo(formatUtcInput(selectedRange.to));
    setError("");
  }

  function run() {
    try {
      const revision = bot.revisions.find((item) => item.number === version);
      if (!revision) throw new Error("Save a strategy revision before running a replay.");
      const alternate = bot.revisions.find((item) => item.number === comparison);
      const data = replayInput(from, to, cash, fee);
      const next = [revision, ...(alternate && alternate !== revision ? [alternate] : [])]
        .map((item) => executeRun(bot.id, item, market, data));
      model.record(next.map((item) => item.primary));
      setResults(next);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Replay failed.");
    }
  }

  const revisionChoices = bot.revisions.map((item) => ({ value: item.number, label: `Version ${item.number}` }));
  return <Page scrollRef={scrollRef} title="Historical replay" subtitle="Test a saved strategy or compare two revisions on the same quote history">
    <WorkspaceSync />
    <Card title="Configure replay" note="Choose the revisions, date range, and simulated costs" icon="play-outline">
      {!latest && <View style={layout.inset}>
        <Label muted>This bot needs a saved revision.</Label>
        <Button variant="text" onPress={() => router.push({ pathname: "/bots/[id]", params: { id: bot.id } })}>Open strategy editor</Button>
      </View>}
      <Choice label="Bot" value={bot.id} choices={model.state.bots.map((item) => ({ value: item.id, label: item.draft.name || "Untitled strategy" }))} onChange={model.select} />
      <Choice label="Historical market" value={market.id}
        choices={available.map((item) => ({ value: item.id, label: `${item.label} (${marketSourceShort(item.source)})` }))}
        onChange={(id) => { const next = available.find((item) => item.id === id); if (next) selectMarket(next); }} />
      <Choice label="Strategy revision" value={version} choices={revisionChoices.length ? revisionChoices : [{ value: 0, label: "No saved revision" }]}
        onChange={(next) => { setVersion(next); if (next === comparison) setComparison(0); }} />
      <Choice label="Compare with" value={comparison}
        choices={[{ value: 0, label: "Single revision" }, ...revisionChoices.filter((item) => item.value !== version)]} onChange={setComparison} />
      <Field label="From (UTC)" value={from} onChangeText={setFrom} autoCapitalize="none" />
      <Field label="To (UTC)" value={to} onChangeText={setTo} autoCapitalize="none" />
      <Field label="Starting cash (USD)" value={cash} onChangeText={setCash} keyboardType="decimal-pad" />
      <Field label="Simulated fee per contract (USD)" value={fee} onChangeText={setFee} keyboardType="decimal-pad" />
      {error ? <InlineMessage error>{error}</InlineMessage> : null}
      <View style={layout.between}>
        <Button icon="document-outline" onPress={() => setShowImport(!showImport)}>{showImport ? "Close import" : "Import CSV"}</Button>
        <Button icon="play-outline" variant="primary" disabled={!model.ready || !version} onPress={run}>{comparison ? "Compare revisions" : "Run replay"}</Button>
      </View>
      {showImport && <ImportForm onImport={(item) => { addImport(item); selectMarket(item); setShowImport(false); }} />}
    </Card>
    {results.length > 0 && <View key={results[0].primary.id} style={layout.stack}
      onLayout={({ nativeEvent }) => {
        const id = results[0].primary.id;
        if (revealedRun.current === id) return;
        revealedRun.current = id;
        scrollRef.current?.scrollTo({ y: Math.max(0, nativeEvent.layout.y - 12), animated: true });
      }}>
      {results.map((item) => <Result run={item} key={item.primary.id} />)}
    </View>}
    {results.length === 2 && <InlineMessage>Version {results[0].revision.number} minus version {results[1].revision.number} in simulated net P&L: {formatMoney(results[0].result.netPnl - results[1].result.netPnl, true)}.</InlineMessage>}
    {model.state.runs.length > 0 && <Card title="Recent replays" icon="time-outline" note="Summary results saved on this device">
      {model.state.runs.slice(0, 12).map((item) => <View key={item.id} style={layout.inset}>
        <View style={layout.between}><Label>{item.strategyName} · v{item.revision}</Label><Label>{formatMoney(item.netPnl, true)}</Label></View>
        <Label muted>{item.market} · {marketSourceLabel(item.source)}</Label>
      </View>)}
    </Card>}
  </Page>;
}

export default function ReplayScreen() {
  const { beta } = useMobileWorkspace();
  return beta ? <PaperBetaScreen /> : <HistoricalReplayScreen />;
}

function HistoricalReplayScreen() {
  const { model } = useMobileWorkspace();
  const { opened } = useLocalSearchParams<{ opened?: string }>();
  const router = useRouter();
  if (!model.ready) return <Page title="Historical replay" subtitle="Test a saved strategy or compare two revisions on the same quote history">
    <WorkspaceSync />
  </Page>;
  if (!model.bot) return <Page title="Historical replay" subtitle="Test a saved strategy or compare two revisions on the same quote history">
    <Card title="No bot to replay" note="Create a bot and save a revision to run it on historical quotes" icon="flask-outline">
      <Button icon="add" variant="primary" onPress={() => router.push("/bots/new")}>New bot</Button>
    </Card>
  </Page>;
  return <Replay key={`${model.bot.id}:${opened ?? ""}`} />;
}
