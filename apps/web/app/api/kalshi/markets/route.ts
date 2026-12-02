import { NextResponse } from "next/server";
import { readAppKey } from "../../../../utils/kalshi/app-key";
import { loadMarketHistory, loadSeriesSnapshot, normalizeKalshiTicker } from "../../../../utils/kalshi/market";
import { resolveTarget } from "../../../../utils/kalshi/targets";
import { readWorkspaceAccount } from "../../../../utils/supabase/session";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers });
}

export async function GET(request: Request) {
  const account = await readWorkspaceAccount();
  if (!account) return error("Sign in to load Kalshi markets.", 401);
  const url = new URL(request.url);
  const targetQuery = url.searchParams.get("target");
  try {
    const credential = readAppKey();
    if (!credential) {
      return targetQuery === null ? NextResponse.json({ configured: false }, { headers })
        : error("Kalshi history is not configured for this app.", 503);
    }
    if (targetQuery !== null) {
      const query = normalizeKalshiTicker(targetQuery, "market or series ticker");
      const [target] = await resolveTarget({ kind: "ticker", query }, credential);
      return target ? NextResponse.json({ target }, { headers }) : error("Kalshi could not find that market or series ticker.", 404);
    }
    const ticker = url.searchParams.get("ticker");
    const series = url.searchParams.get("series");
    const body = ticker ? { market: await loadMarketHistory(ticker, credential) }
      : series ? await loadSeriesSnapshot(series, credential, fetch, url.searchParams.get("snapshot") !== "quote")
      : { configured: true, series: null, current: null, recent: [] };
    return NextResponse.json(body, { headers });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Kalshi market data is unavailable.";
    const status = message.startsWith("Enter a Kalshi") ? 400
      : message.includes("not configured") || message.includes("could not be read") ? 503 : 502;
    return error(message, status);
  }
}
