import {
  appendQuote, dollarUnits, dollarUnitsFromText, kalshiTicker, marketFromCandles, minuteMs, type Market,
} from "@diskari/core";
import { signKalshiRequest } from "./crypto";

const apiBase = "https://external-api.kalshi.com/trade-api/v2";
export type ListedMarket = {
  ticker: string;
  title: string;
  series: string;
  closeTime: number;
  openTime: number | null;
  settlementTime: number | null;
  settled: boolean;
  binary: boolean;
  result: "yes" | "no" | "";
  yesBid: number | null;
  yesAsk: number | null;
};
export type BookQuote = { yesBid: number; yesAsk: number };
export type SeriesSnapshot = {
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

export type Credential = { keyId: string; privateKey: string };

export class KalshiHttpError extends Error {
  constructor(readonly status: number) {
    super(`Kalshi market data is unavailable (${status}).`);
  }
}

export function normalizeKalshiTicker(value: string, label: string) {
  const ticker = value.trim().toUpperCase();
  if (!kalshiTicker.safeParse(ticker).success) throw new Error(`Enter a Kalshi ${label}.`);
  return ticker;
}

export function candlePath(market: { series: string; ticker: string; openTime: number | null; closeTime: number }) {
  const end = Math.floor((market.closeTime + minuteMs) / 1000);
  let startMs = market.openTime ?? market.closeTime - 20 * minuteMs;
  let interval = 1;
  if ((market.closeTime - startMs) / minuteMs > 4_000) {
    interval = 60;
    const cap = 4_000 * 60 * minuteMs;
    if (market.closeTime - startMs > cap) startMs = market.closeTime - cap;
  }
  const start = Math.floor(startMs / 1000);
  return `/series/${encodeURIComponent(market.series)}/markets/${encodeURIComponent(market.ticker)}/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=${interval}`;
}

export async function kalshiGet(pathAndQuery: string, credential: Credential, fetchImpl: typeof fetch = fetch) {
  const url = new URL(apiBase + pathAndQuery);
  const timestamp = Date.now().toString();
  const response = await fetchImpl(url, {
    headers: {
      accept: "application/json",
      "KALSHI-ACCESS-KEY": credential.keyId,
      "KALSHI-ACCESS-TIMESTAMP": timestamp,
      "KALSHI-ACCESS-SIGNATURE": signKalshiRequest(credential.privateKey, timestamp, "GET", url.pathname),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new KalshiHttpError(response.status);
  return response.json() as Promise<unknown>;
}

function dollarField(value: unknown) {
  const units = typeof value === "string" ? dollarUnitsFromText(value) : NaN;
  return Number.isFinite(units) ? units : null;
}

function seriesTicker(record: Record<string, unknown>, ticker: string) {
  if (typeof record.series_ticker === "string" && record.series_ticker.trim()) return record.series_ticker.trim().toUpperCase();
  return ticker.split("-")[0] || ticker;
}

export function listedMarkets(payload: unknown): ListedMarket[] {
  const markets = payload && typeof payload === "object" && "markets" in payload ? payload.markets : null;
  if (!Array.isArray(markets)) throw new Error("Kalshi returned an unexpected market list.");
  return markets.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    if (typeof record.ticker !== "string" || !kalshiTicker.safeParse(record.ticker).success
      || typeof record.close_time !== "string") return [];
    const closeTime = Date.parse(record.close_time);
    if (!Number.isFinite(closeTime)) return [];
    const openTime = typeof record.open_time === "string" ? Date.parse(record.open_time) : NaN;
    const parsedSettlement = typeof record.settlement_ts === "string" ? Date.parse(record.settlement_ts) : NaN;
    const settlementTime = Number.isFinite(parsedSettlement) && parsedSettlement >= closeTime ? parsedSettlement : null;
    const result = record.result === "yes" || record.result === "no" ? record.result : "";
    return [{
      ticker: record.ticker,
      title: (typeof record.title === "string" && record.title.trim())
        || (typeof record.yes_sub_title === "string" && record.yes_sub_title.trim()) || record.ticker,
      series: seriesTicker(record, record.ticker),
      closeTime,
      openTime: Number.isFinite(openTime) ? openTime : null,
      settlementTime,
      settled: record.status === "finalized" || record.status === "settled" || settlementTime !== null || (record.status == null && !!result),
      binary: record.market_type !== "scalar" && !record.mve_collection_ticker,
      result,
      yesBid: dollarField(record.yes_bid_dollars),
      yesAsk: dollarField(record.yes_ask_dollars),
    }];
  });
}

export function bookPrices(payload: unknown): BookQuote | null {
  const book = payload && typeof payload === "object" && "orderbook_fp" in payload
    ? (payload as { orderbook_fp?: { yes_dollars?: unknown; no_dollars?: unknown } }).orderbook_fp : undefined;
  const levels = (value: unknown) => {
    if (!Array.isArray(value) || !value.length) return NaN;
    const last = value[value.length - 1];
    return Array.isArray(last) && typeof last[0] === "string" ? dollarUnitsFromText(last[0]) : NaN;
  };
  const yesBid = levels(book?.yes_dollars);
  const noBid = levels(book?.no_dollars);
  if (!Number.isFinite(yesBid) || !Number.isFinite(noBid)) return null;
  const yesAsk = dollarUnits - noBid;
  if (yesBid > yesAsk || yesAsk > dollarUnits || yesAsk < 0) return null;
  return { yesBid, yesAsk };
}

async function priced(market: ListedMarket, credential: Credential, fetchImpl: typeof fetch) {
  if (market.yesBid !== null && market.yesAsk !== null && market.yesBid <= market.yesAsk) {
    try {
      const book = bookPrices(await kalshiGet(`/markets/${encodeURIComponent(market.ticker)}/orderbook?depth=1`, credential, fetchImpl));
      if (book) return book;
    } catch {
      // A missing book still leaves the market quote usable.
    }
    return { yesBid: market.yesBid, yesAsk: market.yesAsk };
  }
  try {
    return bookPrices(await kalshiGet(`/markets/${encodeURIComponent(market.ticker)}/orderbook?depth=1`, credential, fetchImpl));
  } catch {
    return null;
  }
}

export async function loadSeriesSnapshot(series: string, credential: Credential, fetchImpl: typeof fetch = fetch, includeRecent = true): Promise<SeriesSnapshot> {
  const ticker = normalizeKalshiTicker(series, "series ticker");
  const open = listedMarkets(await kalshiGet(`/markets?series_ticker=${encodeURIComponent(ticker)}&status=open&limit=20`, credential, fetchImpl));
  const settled = includeRecent
    ? listedMarkets(await kalshiGet(`/markets?series_ticker=${encodeURIComponent(ticker)}&status=settled&limit=8`, credential, fetchImpl)) : [];
  const current = [...open].sort((left, right) => left.closeTime - right.closeTime)[0] ?? null;
  const prices = current ? await priced(current, credential, fetchImpl) : null;
  const minutesToClose = current ? (current.closeTime - Date.now()) / minuteMs : 0;
  return {
    configured: true,
    series: ticker,
    current: current ? {
      ticker: current.ticker,
      title: current.title,
      closeTime: current.closeTime,
      minutesToClose,
      yesBid: prices?.yesBid ?? null,
      yesAsk: prices?.yesAsk ?? null,
    } : null,
    recent: settled.map(({ ticker: marketTicker, title, closeTime, result }) => ({ ticker: marketTicker, title, closeTime, result })),
  };
}

export async function loadMarketHistory(ticker: string, credential: Credential, fetchImpl: typeof fetch = fetch): Promise<Market> {
  const marketTicker = normalizeKalshiTicker(ticker, "market ticker");
  const payload = await kalshiGet(`/markets/${encodeURIComponent(marketTicker)}`, credential, fetchImpl);
  const market = payload && typeof payload === "object" && "market" in payload ? (payload as { market: unknown }).market : payload;
  const [listed] = listedMarkets({ markets: [market] });
  if (!listed) throw new Error("Kalshi did not return that market.");
  const candles = await kalshiGet(candlePath(listed), credential, fetchImpl);
  const points = candles && typeof candles === "object" && "candlesticks" in candles
    ? (candles as { candlesticks: unknown }).candlesticks : candles;
  let built = marketFromCandles({
    ticker: listed.ticker,
    title: listed.title,
    closeTime: listed.closeTime,
    outcome: listed.result || undefined,
    candles: points,
  });
  if (listed.closeTime > Date.now()) {
    const book = bookPrices(await kalshiGet(`/markets/${encodeURIComponent(marketTicker)}/orderbook?depth=1`, credential, fetchImpl).catch(() => null));
    if (book) built = appendQuote(built, { time: Date.now(), yesBid: book.yesBid, yesAsk: book.yesAsk, volume: 0 });
  }
  return built;
}
