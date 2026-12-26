import {
  defaultReplay, KalshiHttpError, marketFromCandles, marketRange, minuteMs, priceUnits, runReplay,
  type KalshiReplaySummary, type KalshiTarget, type StrategySpec,
} from "@diskari/core";
import { kalshiGet, listedMarkets, type Credential, type ListedMarket } from "./market";
import { lookupMarket } from "./targets";

const sampleSize = 5;
const maxMinutes = 4_000;
const cash = priceUnits(defaultReplay.cash);
const fee = priceUnits(defaultReplay.fee);

type Candidate = { market: ListedMarket; archived: boolean };

async function recentMarkets(ticker: string, credential: Credential, fetchImpl: typeof fetch) {
  const candidates = new Map<string, Candidate>();
  for (const archived of [false, true]) {
    let cursor = "";
    // Bound paging in sparse series and stop as soon as enough settled markets are found.
    for (let page = 0; page < 3 && candidates.size < sampleSize; page++) {
      const params = new URLSearchParams({ series_ticker: ticker, limit: "30" });
      if (!archived) {
        params.set("status", "settled");
        params.set("min_settled_ts", "1");
      }
      if (cursor) params.set("cursor", cursor);
      const payload = await kalshiGet(`${archived ? "/historical" : ""}/markets?${params}`, credential, fetchImpl);
      for (const market of listedMarkets(payload)) {
        if (!market.binary || !market.result || !market.settled || market.closeTime > Date.now()) continue;
        if (!candidates.has(market.ticker)) candidates.set(market.ticker, { market, archived });
      }
      const next = payload as { cursor?: unknown };
      if (typeof next.cursor !== "string" || !next.cursor || next.cursor === cursor) break;
      cursor = next.cursor;
    }
  }
  return [...candidates.values()].sort((a, b) =>
    (b.market.settlementTime ?? b.market.closeTime) - (a.market.settlementTime ?? a.market.closeTime)
    || a.market.ticker.localeCompare(b.market.ticker)).slice(0, sampleSize);
}

async function replayMarket({ market, archived }: Candidate, strategy: StrategySpec, credential: Credential, fetchImpl: typeof fetch) {
  if (!market.binary || !market.settled || !market.result || market.closeTime > Date.now()) {
    return { ticker: market.ticker, reason: "This market has no settled YES or NO outcome." };
  }

  const start = Math.max(market.openTime ?? 0, market.closeTime - maxMinutes * minuteMs);
  const params = new URLSearchParams({
    start_ts: String(Math.ceil(start / 1000)),
    end_ts: String(Math.floor(market.closeTime / 1000)),
    period_interval: "1",
  });
  const historyPath = `/historical/markets/${market.ticker}/candlesticks?${params}`;
  let payload: unknown;
  try {
    payload = await kalshiGet(archived ? historyPath
      : `/series/${encodeURIComponent(market.series)}/markets/${market.ticker}/candlesticks?${params}`, credential, fetchImpl);
  } catch (error) {
    if (archived || !(error instanceof KalshiHttpError && error.status === 404)) throw error;
    payload = await kalshiGet(historyPath, credential, fetchImpl);
  }

  const candles = (payload as { candlesticks?: unknown } | null)?.candlesticks;
  const built = marketFromCandles({
    ticker: market.ticker, title: market.title, closeTime: market.closeTime, candles,
  });
  built.quotes = built.quotes.filter((quote) => quote.time >= start && quote.time < market.closeTime);
  if (built.quotes.length < 2) throw new Error("Fewer than two usable quotes before market close.");
  built.settlement = { time: market.settlementTime ?? market.closeTime, outcome: market.result };
  const range = marketRange(built);
  const result = runReplay(strategy, built, { ...range, cash, fee });
  return {
    ticker: market.ticker, title: built.label, ...range, outcome: market.result,
    netPnl: result.netPnl, drawdown: result.drawdown, fills: result.fillCount,
    trades: result.trades.map(({ type, time, side, contracts, price, fee, realizedPnl }) => ({
      type, time, side, contracts, price, fee, realizedPnl,
    })),
  };
}

export async function runKalshiReplay(
  target: KalshiTarget, strategy: StrategySpec, credential: Credential, fetchImpl: typeof fetch = fetch,
): Promise<KalshiReplaySummary> {
  const summary: KalshiReplaySummary = { target, cash, fee, markets: [], skipped: [] };
  const exact = target.kind === "market" ? await lookupMarket(target.ticker, credential, fetchImpl) : null;
  if (target.kind === "market" && !exact) {
    summary.skipped.push({ ticker: target.ticker, reason: "Kalshi could not find this market." });
    return summary;
  }
  const candidates = exact ? [exact] : await recentMarkets(target.ticker, credential, fetchImpl);
  const results = await Promise.allSettled(candidates.map((candidate) => replayMarket(candidate, strategy, credential, fetchImpl)));
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      const reason = result.reason instanceof Error ? result.reason.message : "Quote history could not be loaded.";
      summary.skipped.push({ ticker: candidates[index].market.ticker, reason });
    } else if (result.value.reason !== undefined) {
      summary.skipped.push(result.value);
    } else {
      summary.markets.push(result.value);
    }
  });
  return summary;
}
