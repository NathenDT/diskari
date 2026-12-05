import { dollarUnits, favoriteSide, kalshiTarget, type KalshiSeriesSnapshot, type Market } from "@diskari/core";

function cents(units: number) {
  return `${(units / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}¢`;
}

export function kalshiQuotePreview(current: Extract<KalshiSeriesSnapshot, { configured: true }>["current"], showSignal = false) {
  if (!current) return null;
  const { title, minutesToClose, yesBid, yesAsk } = current;
  const seconds = Math.max(0, Math.round(minutesToClose * 60));
  const timeToClose = minutesToClose <= 0 ? "Closed"
    : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s to close`;
  const hasQuote = yesBid !== null && yesAsk !== null;
  const signal = showSignal && hasQuote ? favoriteSide(yesBid, yesAsk, minutesToClose) : null;
  return {
    title, timeToClose, signal,
    yes: hasQuote ? `${cents(yesBid)} / ${cents(yesAsk)}` : "—",
    no: hasQuote ? `${cents(dollarUnits - yesAsk)} / ${cents(dollarUnits - yesBid)}` : "—",
    signalText: !showSignal ? null : signal ? `This strategy would buy ${signal.toUpperCase()}.`
      : !hasQuote ? "Waiting for a quote." : "Neither side is above 95¢ in the last 2.5 minutes.",
  };
}

export async function requestKalshiTarget(url: string, ticker: string, signal: AbortSignal, bearer?: string) {
  const response = await fetch(`${url}?target=${encodeURIComponent(ticker.trim())}`, {
    signal,
    ...(bearer ? { headers: { Authorization: `Bearer ${bearer}` }, credentials: "omit" as const } : {}),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "Kalshi could not verify that ticker.");
  const verified = kalshiTarget.safeParse(body?.target);
  if (!verified.success) throw new Error("Diskari could not read the Kalshi target.");
  return verified.data;
}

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
