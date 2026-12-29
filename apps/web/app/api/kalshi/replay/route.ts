import { kalshiTarget, seriesReplayInput, strategySpec } from "@diskari/core";
import { z } from "zod";
import { readAppKey } from "../../../../utils/kalshi/app-key";
import { runKalshiReplay } from "../../../../utils/kalshi/replay";
import { runSeriesReplay } from "../../../../utils/kalshi/series-replay";
import { allowsApiOrigin, apiBearer, bearerCors, readApiAccount } from "../../../../utils/supabase/api-access";
import { publicTradingAvailable, webTradingProfile } from "../../../../utils/trading-profile";

export const runtime = "nodejs";

const input = z.union([seriesReplayInput, z.strictObject({ target: kalshiTarget, strategy: strategySpec })]);
const headers = bearerCors("POST, OPTIONS");

function error(message: string, status: number) {
  return Response.json({ error: message }, { status, headers });
}

export function OPTIONS() {
  if (webTradingProfile() === "beta") return error("Kalshi replay is unavailable.", 410);
  return new Response(null, { status: 204, headers });
}

export async function POST(request: Request) {
  if (!await publicTradingAvailable()) return error("Kalshi replay is unavailable.", 410);
  const bearer = apiBearer(request);
  if (!allowsApiOrigin(request, bearer)) return error("Open Diskari at the same API origin.", 403);
  if (!await readApiAccount(bearer)) return error("Sign in to replay Kalshi markets.", 401);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return error("Send a JSON request.", 415);
  if (Number(request.headers.get("content-length")) > 16_384) return error("The request is too large.", 413);
  const body = await request.text();
  if (body.length > 16_384) return error("The request is too large.", 413);
  let parsed;
  try {
    parsed = input.safeParse(JSON.parse(body));
  } catch {
    return error("The request is not valid JSON.", 400);
  }
  if (!parsed.success) return error("Check the strategy rules and Kalshi replay inputs.", 400);
  if ("hours" in parsed.data) {
    try {
      return Response.json(await runSeriesReplay(parsed.data), { headers });
    } catch {
      return error("Kalshi series history is temporarily unavailable. Try again.", 502);
    }
  }
  let credential;
  try {
    credential = readAppKey();
  } catch {
    return error("The app Kalshi key could not be read.", 503);
  }
  if (!credential) return error("Kalshi history is not configured for this app.", 503);
  try {
    return Response.json(await runKalshiReplay(parsed.data.target, parsed.data.strategy, credential), { headers });
  } catch {
    return error("Kalshi history is temporarily unavailable. Try again.", 502);
  }
}
