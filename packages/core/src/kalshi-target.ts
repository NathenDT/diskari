import { z } from "zod";

export const kalshiTicker = z.string().regex(/^[A-Z0-9_-]{1,80}$/);

export const kalshiTarget = z.strictObject({
  kind: z.enum(["series", "market"]),
  ticker: kalshiTicker,
  title: z.string().trim().min(1).max(160),
});

export type KalshiTarget = z.infer<typeof kalshiTarget>;

export function sameKalshiTarget(left?: KalshiTarget, right?: KalshiTarget) {
  return left?.kind === right?.kind && left?.ticker === right?.ticker;
}

const replayTrade = z.strictObject({
  type: z.enum(["entry", "exit", "settlement"]),
  time: z.number().int(),
  side: z.enum(["yes", "no"]),
  contracts: z.number().int().positive(),
  price: z.number().int().nonnegative(),
  fee: z.number().int().nonnegative(),
  realizedPnl: z.number().int().optional(),
});

export const kalshiReplaySummary = z.strictObject({
  target: kalshiTarget,
  cash: z.number().int().positive(),
  fee: z.number().int().nonnegative(),
  markets: z.array(z.strictObject({
    ticker: kalshiTicker,
    title: z.string(),
    from: z.number().int(),
    to: z.number().int(),
    outcome: z.enum(["yes", "no"]),
    netPnl: z.number().int(),
    drawdown: z.number().int().nonnegative(),
    fills: z.number().int().nonnegative(),
    trades: z.array(replayTrade).optional(),
  })).max(5),
  skipped: z.array(z.strictObject({ ticker: kalshiTicker, reason: z.string() })).max(5),
});

export type KalshiReplaySummary = z.infer<typeof kalshiReplaySummary>;
