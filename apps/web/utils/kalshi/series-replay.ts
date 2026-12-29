import {
  btc15mSeries, defaultReplay, fetchPublicKalshi, kalshiFields, marketFromCandles, marketRange, minuteMs,
  priceUnits, runReplay, type Market, type SeriesReplayInput, type SeriesReplayResult,
} from "@diskari/core";
import { listedMarkets } from "./market";

const marketMinutes = 15;
// A six-hour window has up to 24 closes. The batch API allows 10,000 periods in one request.
const marketLimit = 25;
const candleMinutes = 1;
const cash = priceUnits(defaultReplay.cash);
const fee = priceUnits(defaultReplay.fee);

export async function runSeriesReplay(
  input: SeriesReplayInput, fetchImpl: typeof fetch = fetch, now = Date.now(),
): Promise<SeriesReplayResult> {
  const to = Math.floor(now / 1000) * 1000;
  const from = to - input.hours * 60 * minuteMs;
  const summary: SeriesReplayResult = {
    window: { from, to },
    assumptions: {
      candleMinutes, cash, cashPolicy: "reset-per-market", fee, feeModel: "flat-per-contract",
      fillModel: "next-quote-bid-ask", liquidity: "traded-volume-only",
    },
    markets: [],
    skipped: [],
  };
  const list = new URLSearchParams({
    series_ticker: btc15mSeries, status: "settled", min_close_ts: String(from / 1000 + 1),
    max_close_ts: String(to / 1000), limit: "100",
  });
  const listings = await fetchPublicKalshi(`/markets?${list}`, fetchImpl);
  const eligible = listedMarkets(listings).flatMap((market) => market.series === btc15mSeries
    && market.binary && market.settled && market.result && market.closeTime > from && market.closeTime <= to
    ? [{ ...market, result: market.result }] : []);
  const candidates = [...new Map(eligible.map((market) => [market.ticker, market])).values()]
    .sort((a, b) => a.closeTime - b.closeTime || a.ticker.localeCompare(b.ticker));
  if (kalshiFields(listings).cursor || candidates.length > marketLimit) {
    throw new Error("The Kalshi series listing exceeded the replay limit.");
  }
  if (!candidates.length) return summary;

  const startOf = (market: typeof candidates[number]) =>
    Math.max(market.openTime ?? 0, market.closeTime - marketMinutes * minuteMs);
  const query = new URLSearchParams({
    market_tickers: candidates.map(({ ticker }) => ticker).join(","),
    start_ts: String(Math.floor(Math.min(...candidates.map(startOf)) / 1000)),
    end_ts: String(Math.ceil(candidates.at(-1)!.closeTime / 1000)),
    period_interval: String(candleMinutes),
  });
  const batch = kalshiFields(await fetchPublicKalshi(`/markets/candlesticks?${query}`, fetchImpl)).markets;
  if (!Array.isArray(batch)) throw new Error("Kalshi returned an unexpected candle list.");
  const candles = new Map(batch.map((item) => {
    const record = kalshiFields(item);
    return [record.market_ticker, record.candlesticks];
  }));

  for (const listing of candidates) {
    const { ticker, title, closeTime, settlementTime, result } = listing;
    const start = startOf(listing);
    let market: Market;
    try {
      market = marketFromCandles({ ticker, title, closeTime, candles: candles.get(ticker) ?? [] });
    } catch (error) {
      summary.skipped.push({ ticker, reason: error instanceof Error ? error.message : "Quote history could not be read." });
      continue;
    }
    market.quotes = market.quotes.filter(({ time }) => time > start && time < closeTime && time % minuteMs === 0);
    if (market.quotes.length < 2) {
      summary.skipped.push({ ticker, reason: "Fewer than two usable one-minute quotes before market close." });
      continue;
    }
    market.settlement = { time: settlementTime ?? closeTime, outcome: result };
    const options = { ...marketRange(market), cash, fee };
    const measure = (strategy: SeriesReplayInput["strategy"]) => {
      const { netPnl, drawdown, fillCount } = runReplay(strategy, market, options);
      return { netPnl, drawdown, fills: fillCount };
    };
    summary.markets.push({
      ticker,
      quotes: { from: market.quotes[0].time, to: market.quotes.at(-1)!.time },
      candles: market.quotes.length,
      expectedCandles: Math.ceil(closeTime / minuteMs) - Math.floor(start / minuteMs) - 1,
      volume: market.quotes.reduce((total, quote) => total + Math.round(quote.volume * 100), 0) / 100,
      edited: measure(input.strategy),
      ...(input.original && { original: measure(input.original) }),
    });
  }
  return summary;
}
