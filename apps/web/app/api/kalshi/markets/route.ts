import { NextResponse } from "next/server";
import { readAppKey } from "../../../../utils/kalshi/app-key";
import { loadMarketHistory, loadSeriesSnapshot, normalizeKalshiTicker } from "../../../../utils/kalshi/market";
import { resolveTarget } from "../../../../utils/kalshi/targets";
import { readWorkspaceAccount } from "../../../../utils/supabase/session";
import { publicTradingAvailable, webTradingProfile } from "../../../../utils/trading-profile";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers });
}

const targetHeaders = {
  ...headers,
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

export function OPTIONS() {
  if (webTradingProfile() === "beta") return error("Kalshi markets are unavailable.", 410);
  return new Response(null, { status: 204, headers: targetHeaders });
}

async function findTarget(request: Request, target: string) {
  const authorization = request.headers.get("authorization");
  const bearer = authorization?.match(/^Bearer (\S+)$/i)?.[1];
  const targetError = (message: string, status: number) => NextResponse.json({ error: message }, { status, headers: targetHeaders });
  const account = authorization ? bearer && await readWorkspaceAccount(bearer) : await readWorkspaceAccount();
  if (!account) return targetError("Sign in to look up a Kalshi market.", 401);
  let ticker: string;
  try {
    ticker = normalizeKalshiTicker(target, "market or series ticker");
  } catch {
    return targetError("Enter a Kalshi market or series ticker.", 400);
  }
  try {
    const [market] = await resolveTarget({ kind: "ticker", query: ticker }, undefined);
    return market
      ? NextResponse.json({ target: market }, { headers: targetHeaders })
      : targetError("Kalshi could not find that market or series ticker.", 404);
  } catch {
    return targetError("Kalshi market lookup is temporarily unavailable. Try again.", 502);
  }
}

export async function GET(request: Request) {
  if (!await publicTradingAvailable()) return error("Kalshi markets are unavailable.", 410);
  const url = new URL(request.url);
  const targetQuery = url.searchParams.get("target");
  if (targetQuery !== null) return findTarget(request, targetQuery);
  if (!await readWorkspaceAccount()) return error("Sign in to load Kalshi markets.", 401);
  try {
    const credential = readAppKey();
    if (!credential) return NextResponse.json({ configured: false }, { headers });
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
