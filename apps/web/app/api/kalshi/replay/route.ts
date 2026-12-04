import { kalshiTarget, strategySpec } from "@diskari/core";
import { z } from "zod";
import { readAppKey } from "../../../../utils/kalshi/app-key";
import { runKalshiReplay } from "../../../../utils/kalshi/replay";
import { readWorkspaceAccount } from "../../../../utils/supabase/session";
import { publicTradingAvailable } from "../../../../utils/trading-profile";

export const runtime = "nodejs";

const input = z.strictObject({ target: kalshiTarget, strategy: strategySpec });
const headers = { "Cache-Control": "no-store" };

function error(message: string, status: number) {
  return Response.json({ error: message }, { status, headers });
}

export async function POST(request: Request) {
  if (!await publicTradingAvailable()) return error("Kalshi replay is unavailable.", 410);
  const origin = request.headers.get("origin");
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== request.headers.get("host"))) {
    return error("Open Diskari at the same API origin.", 403);
  }
  if (!await readWorkspaceAccount()) return error("Sign in to replay Kalshi markets.", 401);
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
  if (!parsed.success) return error("Check the strategy rules and Kalshi target.", 400);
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
