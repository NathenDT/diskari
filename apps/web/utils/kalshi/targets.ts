import { btc15mSeries, KalshiHttpError, kalshiTicker, type KalshiTarget } from "@diskari/core";
import { kalshiGet, listedMarkets, type Credential } from "./market";

export type TargetIntent = { kind: "ticker" | "name"; query: string };

export async function lookupMarket(ticker: string, credential: Credential | undefined, fetchImpl: typeof fetch = fetch) {
  for (const archived of [false, true]) {
    try {
      const payload = await kalshiGet(`${archived ? "/historical" : ""}/markets/${ticker}`, credential, fetchImpl);
      const [market] = listedMarkets({ markets: [property(payload, "market")] });
      if (market?.ticker === ticker) return { market, archived };
      throw new Error("Kalshi returned unexpected market details.");
    } catch (error) {
      if (!(error instanceof KalshiHttpError && error.status === 404)) throw error;
    }
  }
  return null;
}

function property(payload: unknown, key: string) {
  return payload && typeof payload === "object" ? (payload as Record<string, unknown>)[key] : undefined;
}

function asSeries(value: unknown): KalshiTarget | null {
  const ticker = kalshiTicker.safeParse(property(value, "ticker"));
  const title = property(value, "title");
  if (!ticker.success || typeof title !== "string" || !title.trim()) return null;
  return { kind: "series", ticker: ticker.data, title: title.trim().slice(0, 160) };
}

function searchWords(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\bbitcoin\b/g, "btc").replace(/\bethereum\b/g, "eth")
    .replace(/\bnew york city\b/g, "nyc")
    .replace(/\b(\d+)\s*(?:minutes?|mins?|m)\b/g, "$1m")
    .split(" ").filter((word) => word && !["kalshi", "series", "market", "markets", "the", "of"].includes(word));
}

const aliases = new Map([
  ["btc 15m", btc15mSeries], ["15m btc", btc15mSeries], ["btc up or down 15m", btc15mSeries],
  ["nyc daily high", "KXHIGHNY"], ["nyc high temperature", "KXHIGHNY"],
]);

async function lookupSeries(ticker: string, credential: Credential | undefined, fetchImpl: typeof fetch) {
  try {
    const payload = await kalshiGet(`/series/${ticker}`, credential, fetchImpl);
    const target = asSeries(property(payload, "series"));
    if (target?.ticker === ticker) return target;
    throw new Error("Kalshi returned unexpected series details.");
  } catch (error) {
    if (error instanceof KalshiHttpError && error.status === 404) return null;
    throw error;
  }
}

export async function resolveTarget(intent: TargetIntent, credential: Credential | undefined, fetchImpl: typeof fetch = fetch): Promise<KalshiTarget[]> {
  const query = intent.query.trim().toUpperCase();
  const embeddedTickers = [...new Set(query.match(/\bKX[A-Z0-9]+(?:[-_][A-Z0-9]+)*\b/g))];
  const ticker = kalshiTicker.safeParse(embeddedTickers.length === 1 ? embeddedTickers[0] : query);
  // A model can label a real ticker as a name. Resolve it against Kalshi before searching titles.
  if (ticker.success && (intent.kind === "ticker" || embeddedTickers.length === 1 || /[0-9_-]/.test(ticker.data))) {
    const series = await lookupSeries(ticker.data, credential, fetchImpl);
    if (series) return [series];
    const found = await lookupMarket(ticker.data, credential, fetchImpl);
    if (found?.market.binary) {
      return [{ kind: "market", ticker: found.market.ticker, title: found.market.title.slice(0, 160) }];
    }
  }
  if (intent.kind === "ticker") return [];

  const words = searchWords(intent.query);
  if (!words.length) return [];
  const alias = aliases.get(words.join(" "));
  if (alias) {
    const target = await lookupSeries(alias, credential, fetchImpl);
    if (target) return [target];
  }

  const series = property(await kalshiGet("/series", credential, fetchImpl), "series");
  if (!Array.isArray(series)) throw new Error("Kalshi returned an unexpected series catalog.");
  const matches = series.map(asSeries).filter((item): item is KalshiTarget => item !== null).flatMap((target) => {
    if (target.ticker === query) return [{ target, exact: true }];
    const title = searchWords(target.title);
    if (!words.every((word) => title.includes(word))) return [];
    return [{ target, exact: words.join(" ") === title.join(" ") }];
  });
  const exact = matches.filter((match) => match.exact);
  return (exact.length ? exact : matches).map(({ target }) => target)
    .sort((left, right) => left.ticker.localeCompare(right.ticker)).slice(0, 4);
}

// Prefer the title with the fewest words the query did not name. Equal matches use ticker order.
export function chooseKalshiTarget(targets: KalshiTarget[], query: string) {
  const words = searchWords(query);
  const distance = (target: KalshiTarget) => {
    const title = searchWords(target.title);
    const named = searchWords(`${target.title} ${target.ticker}`);
    const extras = title.filter((word) => !words.includes(word)).length;
    const missed = words.filter((word) => !named.includes(word)).length;
    return missed * 100 + extras;
  };
  return [...targets].sort((left, right) => distance(left) - distance(right) || left.ticker.localeCompare(right.ticker))[0] ?? null;
}
