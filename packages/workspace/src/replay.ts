import { useMemo, useState } from "react";
import {
  builtInMarketsV1, defaultReplay, feedReplayInputs, formatUtcInput, marketRange, markets, parseUtcInput, priceUnits, replayCharts,
  runReplay, strategyChanges, toDraft, type FeedFollowUp, type FeedPostInput, type Market, type ReplayResult, type StrategySpec,
} from "@diskari/core";
import { localId, sameDocument, type Bot, type Revision, type RunSummary } from "./persistence";

export { defaultReplay };
export type RunView = { revision: Revision; result: ReplayResult; market: Market; primary: RunSummary };
export type ReplayShare = {
  botId: string;
  revision: Revision;
  sourceId: string;
  followUp: FeedFollowUp;
};

export function comparisonToPublish(share: ReplayShare, includeReplay: boolean): NonNullable<FeedPostInput["comparison"]> {
  return {
    sourceId: share.sourceId,
    originalStrategy: share.followUp.originalStrategy,
    testedStrategy: share.revision.strategy,
    replay: includeReplay ? share.followUp.replay : undefined,
  };
}
type OriginalComparison = {
  source: NonNullable<Bot["source"]>;
  latestVersion: number;
  changes: ReturnType<typeof strategyChanges>;
  outdated?: boolean;
};
type ReplayView = { runs: RunView[]; original?: OriginalComparison };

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
  const [view, setView] = useState<ReplayView>({ runs: [] });
  const [error, setError] = useState("");
  const selection = onVersion ? selectedVersion : localVersion;
  const latest = bot?.revisions.at(-1);
  const savedRevision = bot?.revisions.find((item) => item.number === selection) ?? latest;
  const useDraft = draft !== undefined && (selection === 0 || !bot?.revisions.length);
  const revision = useDraft
    ? (draft ? { number: 0, strategy: draft, savedAt: 0 } : undefined)
    : savedRevision;
  // Copying a published bot saves its source snapshot as version 1. Edits append revisions.
  const original = bot?.source && bot.revisions.find((item) => item.number === 1);
  const alternate = bot?.revisions.find((item) => item.number === selectedComparison && item !== revision);
  const version = revision?.number ?? 0;
  const comparison = alternate?.number ?? 0;
  const input = replayInput(settings.from, settings.to, settings.cash, settings.fee);
  const { runs: results, original: originalComparison } = view;
  const previous = results[0];
  const currentRevision = originalComparison ? savedRevision : revision;
  const previousResult = Boolean(previous && (
    previous.primary.botId !== bot?.id || previous.market !== market
    || previous.revision.number !== currentRevision?.number || !sameDocument(previous.revision.strategy, currentRevision?.strategy)
    || (originalComparison
      ? originalComparison.outdated || originalComparison.latestVersion !== latest?.number
        || !sameDocument(originalComparison.source, bot?.source)
        || !sameDocument(results[1].revision.strategy, original?.strategy)
      : (results[1]?.revision.number ?? 0) !== comparison)
    || previous.primary.from !== input.from || previous.primary.to !== input.to
    || previous.primary.cash !== input.cash || previous.primary.fee !== input.fee
  ));
  const charts = useMemo(() => replayCharts(results.map(({ primary, result }) => ({ ...primary, points: result.equity }))), [results]);

  function shareComparison(): ReplayShare | undefined {
    if (previousResult || !previous || !originalComparison) return;
    const { from, to, cash, fee, botId } = previous.primary;
    const replay = builtInMarketsV1.some((fixture) => fixture === previous.market)
      ? feedReplayInputs.safeParse({ dataset: "sample-v1", marketId: previous.market.id, from, to, cash, fee }) : undefined;
    return {
      botId, revision: previous.revision, sourceId: originalComparison.source.exampleId,
      followUp: {
        sourceCreator: originalComparison.source.creator,
        originalStrategy: results[1].revision.strategy,
        ...(replay?.success ? { replay: replay.data } : {}),
      },
    };
  }

  function invalidateOriginal() {
    setView((current) => current.original && !current.original.outdated
      ? { ...current, original: { ...current.original, outdated: true } } : current);
  }

  function selectMarket(next: Market) {
    invalidateOriginal();
    setMarketId(next.id);
    setSettings((current) => ({ ...current, ...replayDates(next) }));
    setError("");
  }

  function setVersion(next: number) {
    if (next !== version) invalidateOriginal();
    if (onVersion) onVersion(next);
    else setLocalVersion(next);
    if (next === selectedComparison) setSelectedComparison(0);
  }

  function updateSetting(field: keyof typeof settings, value: string) {
    if (settings[field] !== value) invalidateOriginal();
    setSettings((current) => ({ ...current, [field]: value }));
  }

  function run(compareOriginal = false) {
    const primary = compareOriginal ? savedRevision : revision;
    const baseline = compareOriginal ? original : alternate;
    if (!bot || !primary || (compareOriginal && !baseline)) return;
    try {
      const revisions = baseline ? [primary, baseline] : [primary];
      const runs = revisions.map((item) => executeRun(bot.id, item, market, input));
      record(runs.map((item) => item.primary));
      if (compareOriginal && version !== primary.number) setVersion(primary.number);
      setView({
        runs,
        original: compareOriginal && original && bot.source && latest ? {
          source: bot.source,
          latestVersion: latest.number,
          changes: strategyChanges(toDraft(original.strategy), primary.strategy),
        } : undefined,
      });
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
    originalComparison, originalVersion: original ? savedRevision?.number : undefined,
    seriesSetup: { revision, savedRevision, original: original || undefined, latestVersion: latest?.number },
    results, charts, previousResult, error, run: () => run(), runOriginal: () => run(true), shareComparison,
  };
}
