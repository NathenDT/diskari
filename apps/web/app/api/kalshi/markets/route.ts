import { NextResponse } from "next/server";
import { readAppKey } from "../../../../utils/kalshi/app-key";
import { loadMarketHistory, loadSeriesSnapshot } from "../../../../utils/kalshi/market";
import { readWorkspaceAccount } from "../../../../utils/supabase/session";

export const runtime = "nodejs";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const account = await readWorkspaceAccount();
  if (!account) return error("Sign in to load Kalshi markets.", 401);
  try {
    const credential = readAppKey();
    if (!credential) return NextResponse.json({ configured: false }, { headers: { "Cache-Control": "no-store" } });
    const url = new URL(request.url);
    const ticker = url.searchParams.get("ticker");
    const series = url.searchParams.get("series");
    const body = ticker ? { market: await loadMarketHistory(ticker, credential) }
      : series ? await loadSeriesSnapshot(series, credential)
      : { configured: true, series: null, current: null, recent: [] };
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Kalshi market data is unavailable.";
    const status = message.startsWith("Enter a Kalshi") ? 400
      : message.includes("not configured") || message.includes("could not be read") ? 503 : 502;
    return error(message, status);
  }
}
