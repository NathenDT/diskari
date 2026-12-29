import {
  formatMoney, formatUtcInput, seriesReplayResult, strategyChanges, toDraft,
  type SeriesReplayHours, type SeriesReplayResult,
} from "@diskari/core";
import { useEffect, useRef, useState } from "react";
import { requestKalshiReplay } from "./chat-replay";
import { sameDocument, type Revision } from "./persistence";
import { replayVersionLabel } from "./replay";

export type SeriesReplaySetup = {
  revision?: Revision;
  savedRevision?: Revision;
  original?: Revision;
  latestVersion?: number;
};
type Run = { revision: Revision; original?: Revision; hours: SeriesReplayHours; latestVersion?: number };

export function useSeriesReplay({ revision, savedRevision, original, latestVersion }: SeriesReplaySetup,
  url: string, accessToken?: () => Promise<string>) {
  const [hours, setHours] = useState<SeriesReplayHours>(6);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [completed, setCompleted] = useState<{ run: Run; result: SeriesReplayResult }>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  async function run(compareOriginal = false) {
    const edited = compareOriginal ? savedRevision : revision;
    if (!edited || (compareOriginal && !original) || active.current) return;
    const baseline = compareOriginal ? original : undefined;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const value = await requestKalshiReplay(url, { hours, strategy: edited.strategy, original: baseline?.strategy },
        controller.signal, accessToken);
      const parsed = seriesReplayResult.safeParse(value);
      if (!parsed.success) throw new Error("Diskari could not read the Kalshi series replay.");
      setCompleted({ run: { revision: edited, original: baseline, hours, latestVersion }, result: parsed.data });
    } catch (cause) {
      if (active.current !== controller) return;
      setError(controller.signal.aborted ? "Kalshi series replay timed out. Try again."
        : cause instanceof Error ? cause.message : "Kalshi series replay failed. Try again.");
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  const last = completed?.run;
  const outdated = last && (last.hours !== hours || last.latestVersion !== latestVersion
    || !sameDocument(last.revision, last.original ? savedRevision : revision)
    || (last.original && !sameDocument(last.original, original)));
  return {
    hours, setHours, busy, error, run, outdated, completed,
    changes: last?.original ? strategyChanges(toDraft(last.original.strategy), last.revision.strategy) : [],
    comparisonVersion: original && savedRevision ? replayVersionLabel(savedRevision.number) : undefined,
  };
}

export function seriesReplayRange(from: number, to: number) {
  return `${formatUtcInput(from).replace("T", " ")} – ${formatUtcInput(to).replace("T", " ")} UTC`;
}

export function seriesReplayCoverage({ window, markets, skipped, assumptions }: SeriesReplayResult) {
  const eligible = markets.length + skipped.length;
  const missingCandles = markets.filter((market) => market.candles < market.expectedCandles).length;
  const volume = markets.reduce((total, market) => total + market.volume, 0);
  return {
    count: `${markets.length} of ${eligible} eligible markets replayed`,
    partial: skipped.length > 0 || missingCandles > 0,
    missingCandles,
    requested: seriesReplayRange(window.from, window.to),
    actual: markets.length > 0 ? seriesReplayRange(Math.min(...markets.map(({ quotes }) => quotes.from)),
      Math.max(...markets.map(({ quotes }) => quotes.to))) : undefined,
    assumptions: [
      `${assumptions.candleMinutes}-minute Kalshi bid/ask candles. Each revision starts each market with ${formatMoney(assumptions.cash)} in simulated cash.`,
      `Orders use the next available pre-close quote: buys at the ask and sells at the bid. The fee is a flat ${formatMoney(assumptions.fee)} per contract on buys and sells. Settlement has no fee.`,
      `Usable candles report ${volume.toLocaleString("en-US", { maximumFractionDigits: 2 })} contracts traded. Order-book depth is unavailable and the replay assumes full fills. Agent forecasts are disabled.`,
    ],
  };
}

export function seriesReplayMetrics(markets: SeriesReplayResult["markets"], side: "edited" | "original") {
  let netPnl = 0;
  let drawdown = 0;
  let fills = 0;
  for (const market of markets) {
    const value = market[side];
    if (!value) continue;
    netPnl += value.netPnl;
    drawdown = Math.max(drawdown, value.drawdown);
    fills += value.fills;
  }
  return { netPnl, drawdown, fills };
}
