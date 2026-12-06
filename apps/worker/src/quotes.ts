import {
  dollarUnits, dollarUnitsFromText, fetchPublicKalshi, KalshiHttpError, kalshiFields, kalshiTicker,
  type ContractSide,
} from "@diskari/core";

export function readMarket(value: unknown) {
  const row = kalshiFields(value);
  const ticker = kalshiTicker.safeParse(row.ticker);
  const openTime = Date.parse(String(row.open_time ?? ""));
  const closeTime = Date.parse(String(row.close_time ?? ""));
  if (!ticker.success || row.market_type !== "binary" || row.mve_collection_ticker
    || !Number.isFinite(openTime) || !Number.isFinite(closeTime)) return null;
  const yesBid = dollarUnitsFromText(String(row.yes_bid_dollars ?? ""));
  const yesAsk = dollarUnitsFromText(String(row.yes_ask_dollars ?? ""));
  const volume = Number(row.volume_fp ?? NaN);
  const bidSize = Number(row.yes_bid_size_fp ?? NaN);
  const askSize = Number(row.yes_ask_size_fp ?? NaN);
  const twoSided = (Number.isNaN(bidSize) ? yesBid > 0 : bidSize > 0)
    && (Number.isNaN(askSize) ? yesAsk < dollarUnits : askSize > 0);
  const quote = twoSided && yesBid >= 0 && yesBid <= yesAsk && yesAsk <= dollarUnits ? { yesBid, yesAsk } : null;
  const text = (field: unknown, max: number) => typeof field === "string" ? field.trim().slice(0, max) : "";
  const title = [text(row.title, 180), text(row.yes_sub_title, 80)].filter(Boolean).join(" — ").slice(0, 240);
  const rules = text(row.rules_primary, 1500);
  const outcome: ContractSide | null = row.result === "yes" || row.result === "no" ? row.result : null;
  const settlementTime = Date.parse(String(row.settlement_ts ?? ""));
  const finalized = row.status === "finalized" || row.status === "settled";
  return {
    ticker: ticker.data, title, rules, openTime, closeTime, quote, volume: Number.isFinite(volume) && volume >= 0 ? volume : null,
    active: row.status === "active" || row.status === "open",
    settlement: finalized && outcome ? { outcome, time: Number.isFinite(settlementTime) ? settlementTime : closeTime } : null,
  };
}

export type LiveMarket = NonNullable<ReturnType<typeof readMarket>>;
export type QuoteSource = ReturnType<typeof publicQuoteSource>;

export function publicQuoteSource(fetchImpl: typeof fetch = fetch) {
  let retryAt = 0;
  async function get(path: string) {
    if (retryAt > Date.now()) throw new KalshiHttpError(429, retryAt - Date.now());
    try {
      return kalshiFields(await fetchPublicKalshi(path, fetchImpl));
    } catch (error) {
      if (error instanceof KalshiHttpError && error.status === 429) {
        retryAt = Math.max(retryAt, Date.now() + Math.max(10_000, error.retryAfterMs));
      }
      throw error;
    }
  }

  return {
    async market(ticker: string) {
      try {
        const market = readMarket((await get(`/markets/${ticker}`)).market);
        return market?.ticker === ticker ? market : null;
      } catch (error) {
        if (!(error instanceof KalshiHttpError && error.status === 404)) throw error;
        const archived = readMarket((await get(`/historical/markets/${ticker}`)).market);
        return archived?.ticker === ticker ? archived : null;
      }
    },
    async series(ticker: string, now: number) {
      const markets: LiveMarket[] = [];
      let cursor = "";
      do {
        const params = new URLSearchParams({ series_ticker: ticker, status: "open", limit: "200", mve_filter: "exclude" });
        if (cursor) params.set("cursor", cursor);
        const page = await get(`/markets?${params}`);
        if (!Array.isArray(page.markets)) throw new Error("Kalshi returned an invalid market list.");
        for (const row of page.markets) {
          const market = readMarket(row);
          if (market?.active && market.openTime <= now && market.closeTime > now) markets.push(market);
        }
        const next = typeof page.cursor === "string" ? page.cursor : "";
        if (next && next === cursor) throw new Error("Kalshi repeated its market cursor.");
        cursor = next;
      } while (cursor);
      return markets.sort((left, right) => left.closeTime - right.closeTime || left.ticker.localeCompare(right.ticker));
    },
  };
}
