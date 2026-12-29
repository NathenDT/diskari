import { formatMoney, type SeriesReplayHours } from "@diskari/core";
import {
  replayVersionLabel, seriesReplayCoverage, seriesReplayMetrics, seriesReplayRange, useSeriesReplay, type SeriesReplaySetup,
} from "@diskari/workspace";
import { View } from "react-native";
import { Details } from "./bot-replay";
import { apiOrigin, mobileAccessToken } from "./context";
import { Button, Choice, InlineMessage, Label, layout } from "./ui";

export function SeriesReplay({ setup, ready }: { setup: SeriesReplaySetup; ready: boolean }) {
  const replay = useSeriesReplay(setup, apiOrigin ? `${apiOrigin}/api/kalshi/replay` : "", mobileAccessToken);
  const completed = replay.completed;
  const coverage = completed && seriesReplayCoverage(completed.result);
  return <View style={layout.panel}>
    <Details label="Kalshi series replay">
      <Label>Bitcoin 15-minute markets (KXBTC15M)</Label>
      <Choice<SeriesReplayHours> label="Settled market window" value={replay.hours} choices={[
        { value: 3, label: "Last 3 hours" }, { value: 6, label: "Last 6 hours" },
      ]} onChange={replay.setHours} />
      <Button disabled={!ready || !setup.revision || replay.busy} onPress={() => void replay.run()}>Run series replay</Button>
      {replay.comparisonVersion && <>
        <Button disabled={!ready || replay.busy} onPress={() => void replay.run(true)}>Compare series with original</Button>
        <Label muted>Comparison uses {replay.comparisonVersion.toLowerCase()} and the original strategy.</Label>
      </>}
      {replay.busy && <InlineMessage>Replaying Kalshi series…</InlineMessage>}
      {replay.error !== "" && <InlineMessage error>{replay.error}</InlineMessage>}
      {completed && coverage && <>
        <Label>{replayVersionLabel(completed.run.revision.number)}{completed.run.original && " vs original"} · Kalshi series</Label>
        {replay.outdated && <InlineMessage>These series results are out of date. Run the current setup to update them.</InlineMessage>}
        <Label>{coverage.count}{coverage.partial && " · Partial coverage"}</Label>
        <Label muted>Requested market closes · {coverage.requested}</Label>
        <Label muted>{coverage.actual ? `Actual quote range · ${coverage.actual}` : "No usable settled market history was available."}</Label>
        {coverage.missingCandles > 0 && <Label>Markets with incomplete candle coverage · {coverage.missingCandles}</Label>}
        {completed.result.markets.length > 0 && (completed.run.original ? ["edited", "original"] as const : ["edited"] as const).map((side) => {
          const metrics = seriesReplayMetrics(completed.result.markets, side);
          return <View key={side} style={layout.inset}>
            <Label>{side === "original" ? "Original" : replayVersionLabel(completed.run.revision.number)}</Label>
            <Label>Simulated net P&amp;L {formatMoney(metrics.netPnl, true)} · {metrics.fills} fills</Label>
            <Label>Worst per-market drawdown {formatMoney(metrics.drawdown)}</Label>
          </View>;
        })}
        {completed.run.original && <Details label="Strategy changes">
          {replay.changes.length ? replay.changes.map(({ label, before, after }) => <View key={label} style={layout.inset}>
            <Label>{label}</Label><Label muted>{before || "—"} → {after || "—"}</Label>
          </View>) : <Label>No strategy changes.</Label>}
        </Details>}
        {completed.result.markets.length > 0 && <Details label="Replayed markets">
          {completed.result.markets.map(({ ticker, quotes, candles, expectedCandles, edited, original }) => <View key={ticker} style={layout.inset}>
            <Label>{ticker} · {candles}/{expectedCandles} candles</Label>
            <Label muted>{seriesReplayRange(quotes.from, quotes.to)}</Label>
            <Label>{replayVersionLabel(completed.run.revision.number)} {formatMoney(edited.netPnl, true)}
              {original && ` · Original ${formatMoney(original.netPnl, true)}`}</Label>
          </View>)}
        </Details>}
        {completed.result.skipped.length > 0 && <Details label={`Skipped markets (${completed.result.skipped.length})`}>
          {completed.result.skipped.map(({ ticker, reason }) => <Label key={ticker}>{ticker} · {reason}</Label>)}
        </Details>}
        <Details label="Simulation assumptions">
          {coverage.assumptions.map((text) => <Label muted key={text}>{text}</Label>)}
        </Details>
      </>}
    </Details>
  </View>;
}
