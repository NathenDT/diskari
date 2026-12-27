import { useMemo, useState } from "react";
import {
  defaultReplay, formatUtcInput, marketRange, markets, parseUtcInput, priceUnits, replayCharts, runReplay,
  type Market, type ReplayResult, type StrategySpec,
} from "@diskari/core";
import { localId, sameDocument, type Bot, type Revision, type RunSummary } from "./persistence";

export { defaultReplay };
export type RunView = { revision: Revision; result: ReplayResult; market: Market; primary: RunSummary };

export function replayVersionLabel(number: number) {
  return number === 0 ? "Draft" : `Version ${number}`;
}

export function defaultRange(market: Market) {
  const { from, to } = marketRange(market);
  return { from, to, cash: priceUnits(defaultReplay.cash), fee: priceUnits(defaultReplay.fee) };
}

export function replayInput(from: string, to: string, cash: string, fee: string) {
  return { from: parseUtcInput(from), to: parseUtcInput(to), cash: priceUnits(cash), fee: priceUnits(fee) };
}

export function executeRun(botId: string, revision: Revision, market: Market, options: ReturnType<typeof replayInput>): RunView {
  const result = runReplay(revision.strategy, market, options);
  return {
    revision, result, market,
    primary: {
      id: localId(), botId, strategyName: revision.strategy.name, revision: revision.number,
      market: market.label, source: market.source, from: options.from, to: options.to,
      cash: options.cash, fee: options.fee, netPnl: result.netPnl, drawdown: result.drawdown, fills: result.fillCount,
    },
  };
}

function replayDates(market: Market) {
  const { from, to } = marketRange(market);
  return { from: formatUtcInput(from), to: formatUtcInput(to) };
}

export function useReplaySetup(bot: Bot | undefined, imports: Market[], record: (runs: RunSummary[]) => void, {
  draft, syntheticMarket, selectedVersion, onVersion,
}: {
  draft?: StrategySpec | null; syntheticMarket?: Market;
  selectedVersion?: number; onVersion?: (version: number) => void;
} = {}) {
  const available = syntheticMarket ? [syntheticMarket] : [...markets, ...imports];
  const [marketId, setMarketId] = useState(() =>
    (available.find((item) => item.id === bot?.suggestedMarketId) ?? available[0]).id);
  const market = available.find((item) => item.id === marketId) ?? available[0];
  const [settings, setSettings] = useState(() => ({ ...replayDates(market), ...defaultReplay }));
  const [localVersion, setLocalVersion] = useState<number>();
  const [selectedComparison, setSelectedComparison] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [tool, setTool] = useState<"csv" | "kalshi" | null>(null);
  const [results, setResults] = useState<RunView[]>([]);
  const [error, setError] = useState("");
  const selection = onVersion ? selectedVersion : localVersion;
  const useDraft = draft !== undefined && (selection === 0 || !bot?.revisions.length);
  const revision = useDraft
    ? (draft ? { number: 0, strategy: draft, savedAt: 0 } : undefined)
    : bot?.revisions.find((item) => item.number === selection) ?? bot?.revisions.at(-1);
  const alternate = bot?.revisions.find((item) => item.number === selectedComparison && item !== revision);
  const version = revision?.number ?? 0;
  const comparison = alternate?.number ?? 0;
  const input = replayInput(settings.from, settings.to, settings.cash, settings.fee);
  const previous = results[0];
  const previousResult = Boolean(previous && (
    previous.market !== market || previous.revision.number !== version || !sameDocument(previous.revision.strategy, revision?.strategy)
    || (results[1]?.revision.number ?? 0) !== comparison
    || previous.primary.from !== input.from || previous.primary.to !== input.to
    || previous.primary.cash !== input.cash || previous.primary.fee !== input.fee
  ));
  const charts = useMemo(() => replayCharts(results.map(({ primary, result }) => ({ ...primary, points: result.equity }))), [results]);

  function selectMarket(next: Market) {
    setMarketId(next.id);
    setSettings((current) => ({ ...current, ...replayDates(next) }));
    setError("");
  }

  function setVersion(next: number) {
    if (onVersion) onVersion(next);
    else setLocalVersion(next);
    if (next === selectedComparison) setSelectedComparison(0);
  }

  function updateSetting(field: keyof typeof settings, value: string) {
    setSettings((current) => ({ ...current, [field]: value }));
  }

  function run() {
    if (!bot || !revision) return;
    try {
      const revisions = alternate ? [revision, alternate] : [revision];
      const next = revisions.map((item) => executeRun(bot.id, item, market, input));
      record(next.map((item) => item.primary));
      setResults(next);
      setError("");
      setAdvanced(false);
      setTool(null);
      setCollapsed(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Replay failed.");
      setAdvanced(true);
      setCollapsed(false);
    }
  }

  return {
    available, market, selectMarket, settings, updateSetting, version, setVersion, canRun: Boolean(revision), comparison, setComparison: setSelectedComparison,
    collapsed, edit: () => setCollapsed(false), advanced, toggleAdvanced: () => setAdvanced((open) => !open),
    tool, toggleTool: (next: NonNullable<typeof tool>) => setTool((open) => open === next ? null : next), closeTool: () => setTool(null),
    results, charts, previousResult, error, run,
  };
}
