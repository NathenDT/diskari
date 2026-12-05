import { z } from "zod";
import { centUnits, dollarUnits, dollarUnitsFromText, type Market, type Quote } from "./market";
import type { ContractSide } from "./strategy";

export const btc15mSeries = "KXBTC15M";

export function favoriteSide(yesBid: number, yesAsk: number, minutesToClose: number): ContractSide | null {
  if (minutesToClose < 0 || minutesToClose > 2.5) return null;
  const yesMid = (yesBid + yesAsk) / 2 / centUnits;
  const noMid = (2 * dollarUnits - yesBid - yesAsk) / 2 / centUnits;
  if (yesMid < 95 && noMid < 95) return null;
  return yesMid >= noMid ? "yes" : "no";
}

const currentCandle = z.object({
  end_period_ts: z.number(),
  yes_bid: z.object({ close_dollars: z.string() }),
  yes_ask: z.object({ close_dollars: z.string() }),
  volume_fp: z.string(),
});

const historicalCandle = z.object({
  end_period_ts: z.number(),
  yes_bid: z.object({ close: z.string() }),
  yes_ask: z.object({ close: z.string() }),
  volume: z.string(),
}).transform((record) => ({
  end_period_ts: record.end_period_ts,
  yes_bid: { close_dollars: record.yes_bid.close },
  yes_ask: { close_dollars: record.yes_ask.close },
  volume_fp: record.volume,
}));
const candle = z.union([currentCandle, historicalCandle]);

export function quotesFromCandles(candles: unknown): Quote[] {
  if (!Array.isArray(candles)) throw new Error("Kalshi did not return candlesticks.");
  const byTime = new Map<number, Quote>();
  for (const item of candles) {
    const parsed = candle.safeParse(item);
    if (!parsed.success) continue;
    const yesBid = dollarUnitsFromText(parsed.data.yes_bid.close_dollars);
    const yesAsk = dollarUnitsFromText(parsed.data.yes_ask.close_dollars);
    const volume = Number(parsed.data.volume_fp);
    if (!Number.isFinite(yesBid) || !Number.isFinite(yesAsk) || yesBid > yesAsk || yesAsk > dollarUnits) continue;
    if (!Number.isFinite(volume) || volume < 0 || volume > 1_000_000_000) continue;
    const time = parsed.data.end_period_ts * 1000;
    if (!Number.isFinite(time)) continue;
    byTime.set(time, { time, yesBid, yesAsk, volume });
  }
  const quotes = [...byTime.values()].sort((left, right) => left.time - right.time);
  if (quotes.length < 2) throw new Error("Kalshi did not return enough quotes for this market.");
  return quotes;
}

export function marketFromCandles(details: {
  ticker: string;
  title: string;
  closeTime: number;
  outcome?: "yes" | "no";
  candles: unknown;
}): Market {
  const label = (details.title.trim() || details.ticker).slice(0, 80);
  const quotes = quotesFromCandles(details.candles).filter((quote) => quote.time <= details.closeTime);
  if (quotes.length < 2) throw new Error("Kalshi did not return enough quotes for this market.");
  return {
    id: details.ticker,
    label,
    context: "Kalshi",
    source: "kalshi",
    closeTime: details.closeTime,
    quotes,
    settlement: details.outcome ? { time: details.closeTime, outcome: details.outcome } : undefined,
  };
}

export function appendQuote(market: Market, quote: Quote): Market {
  if (quote.time > market.closeTime || quote.yesBid > quote.yesAsk || quote.yesAsk > dollarUnits) return market;
  const quotes = [...market.quotes.filter((item) => item.time !== quote.time), quote]
    .sort((left, right) => left.time - right.time);
  return { ...market, quotes };
}
export type KalshiSeriesSnapshot = { configured: false } | {
  configured: true;
  series: string | null;
  current: {
    ticker: string;
    title: string;
    closeTime: number;
    minutesToClose: number;
    yesBid: number | null;
    yesAsk: number | null;
  } | null;
  recent: { ticker: string; title: string; closeTime: number; result: "yes" | "no" | "" }[];
};
