import { z } from "zod";
import { builtInMarketsV1 } from "./fixtures";
import { dollarUnits, formatMoney, formatUtcInput } from "./market";
import { runReplay } from "./replay";
import { strategyChanges, strategySpec, toDraft, type StrategySpec } from "./strategy";

export const feedReplayInputs = z.strictObject({
  dataset: z.literal("sample-v1"),
  marketId: z.string(),
  from: z.int().min(-8_640_000_000_000_000).max(8_640_000_000_000_000),
  to: z.int().min(-8_640_000_000_000_000).max(8_640_000_000_000_000),
  cash: z.int().min(1).max(1_000_000 * dollarUnits),
  fee: z.int().min(0).max(dollarUnits),
}).refine(({ marketId, from, to }) => from < to && Boolean(builtInMarketsV1.find(({ id }) => id === marketId)
  ?.quotes.some(({ time }) => time >= from && time <= to)), "Choose a range with quotes from a built-in dataset.");

export type FeedReplayInputs = z.infer<typeof feedReplayInputs>;

export const feedFollowUp = z.strictObject({
  sourceCreator: z.string().trim().min(1).max(80),
  originalStrategy: strategySpec,
  replay: feedReplayInputs.optional(),
});

export type FeedFollowUp = z.infer<typeof feedFollowUp>;

export function describeFeedFollowUp(followUp: FeedFollowUp, strategy: StrategySpec) {
  const { sourceCreator, originalStrategy, replay } = followUp;
  const credit = `Based on ${originalStrategy.name} by @${sourceCreator}`;
  const changes = strategyChanges(toDraft(originalStrategy), strategy);
  if (!replay) return { credit, changes };

  // Evidence stores the recipe, never client-supplied metrics. Keep this dataset and
  // the replay behavior for sample-v1 reproducible when introducing new versions.
  const market = builtInMarketsV1.find(({ id }) => id === replay.marketId)!;
  const summarize = (spec: StrategySpec) => {
    const { netPnl, drawdown, fillCount } = runReplay(spec, market, replay);
    return `${formatMoney(netPnl, true)} net P&L · ${formatMoney(drawdown)} max drawdown · ${fillCount} ${fillCount === 1 ? "fill" : "fills"}`;
  };
  const utc = (time: number) => formatUtcInput(time).replace("T", " ");
  return {
    credit, changes,
    evidence: {
      dataset: `${market.label} · Diskari built-in sample quotes (synthetic)`,
      dates: `${utc(replay.from)} – ${utc(replay.to)} UTC`,
      assumptions: `${formatMoney(replay.cash)} starting cash per run · ${formatMoney(replay.fee)} fee per contract fill`,
      original: summarize(originalStrategy),
      tested: summarize(strategy),
    },
  };
}
