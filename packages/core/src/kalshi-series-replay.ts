import { z } from "zod";
import { kalshiTicker } from "./kalshi-target";
import { strategySpec } from "./strategy";

export const seriesReplayHours = z.union([z.literal(3), z.literal(6)]);
export type SeriesReplayHours = z.infer<typeof seriesReplayHours>;

export const seriesReplayInput = z.strictObject({
  hours: seriesReplayHours,
  strategy: strategySpec,
  original: strategySpec.optional(),
});
export type SeriesReplayInput = z.infer<typeof seriesReplayInput>;

const timestamp = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const range = z.strictObject({ from: timestamp, to: timestamp });
const metrics = z.strictObject({ netPnl: z.number().int(), drawdown: count, fills: count });
export const seriesReplayResult = z.strictObject({
  window: range,
  assumptions: z.strictObject({
    candleMinutes: z.literal(1),
    cash: count,
    cashPolicy: z.literal("reset-per-market"),
    fee: count,
    feeModel: z.literal("flat-per-contract"),
    fillModel: z.literal("next-quote-bid-ask"),
    liquidity: z.literal("traded-volume-only"),
  }),
  markets: z.array(z.strictObject({
    ticker: kalshiTicker,
    quotes: range,
    candles: count,
    expectedCandles: count,
    volume: z.number().nonnegative(),
    edited: metrics,
    original: metrics.optional(),
  })),
  skipped: z.array(z.strictObject({ ticker: kalshiTicker, reason: z.string() })),
});
export type SeriesReplayResult = z.infer<typeof seriesReplayResult>;
