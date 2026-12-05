import type { KalshiSeriesSnapshot, Market } from "@diskari/core";

export function kalshiMarketChoices(snapshot: KalshiSeriesSnapshot | null) {
  if (!snapshot?.configured) return [];
  return [
    ...(snapshot.current ? [{ value: snapshot.current.ticker, label: snapshot.current.title }] : []),
    ...snapshot.recent.filter((item) => item.ticker !== snapshot.current?.ticker)
      .map((item) => ({ value: item.ticker, label: item.title })),
  ];
}

export async function requestKalshiMarket(
  url: string, query: { series: string; snapshot?: "quote" } | { ticker: string }, signal: AbortSignal, bearer?: string,
) {
  const fallback = "ticker" in query ? "That market history could not be loaded." : "The Kalshi market could not be loaded.";
  const params = new URLSearchParams();
  if ("ticker" in query) params.set("ticker", query.ticker);
  else {
    if (query.series) params.set("series", query.series);
    if (query.snapshot) params.set("snapshot", query.snapshot);
  }
  const response = await fetch(params.size ? `${url}?${params}` : url, {
    signal,
    ...(bearer ? { headers: { Authorization: `Bearer ${bearer}` }, credentials: "omit" as const } : {}),
  });
  const body = await response.json().catch(() => null) as (KalshiSeriesSnapshot | { market: Market } | { error: string }) | null;
  if (!body || typeof body !== "object") throw new Error(fallback);
  if ("error" in body) throw new Error(body.error);
  if (!response.ok) throw new Error(fallback);
  return body;
}
