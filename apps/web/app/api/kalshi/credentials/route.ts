import { NextResponse } from "next/server";
import { z } from "zod";
import { allowsApiOrigin, apiBearer, bearerCors, readApiAccount } from "../../../../utils/supabase/api-access";
import { clearCredential, credentialStatus } from "../../../../utils/kalshi/store";
import { publicTradingAvailable, webTradingProfile } from "../../../../utils/trading-profile";

export const runtime = "nodejs";

const clearBody = z.strictObject({});
const headers = bearerCors("GET, DELETE, OPTIONS");

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers });
}

async function accountOrError(request: Request) {
  const bearer = apiBearer(request);
  if (!allowsApiOrigin(request, bearer)) return error("Open Diskari at the same API origin.", 403);
  const account = await readApiAccount(bearer);
  return account ?? error("Sign in to manage your saved Kalshi key.", 401);
}

export function OPTIONS() {
  if (webTradingProfile() === "beta") return error("Kalshi connections are unavailable.", 410);
  return new Response(null, { status: 204, headers });
}

export async function GET(request: Request) {
  if (!await publicTradingAvailable()) return error("Kalshi connections are unavailable.", 410);
  const account = await accountOrError(request);
  if (account instanceof Response) return account;
  try {
    return NextResponse.json(await credentialStatus(account.id), { headers });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Kalshi credentials could not be read.", 503);
  }
}

export async function POST() {
  return error("Diskari no longer accepts personal Kalshi keys.", 410);
}

export async function DELETE(request: Request) {
  if (!await publicTradingAvailable()) return error("Kalshi connections are unavailable.", 410);
  const account = await accountOrError(request);
  if (account instanceof Response) return account;
  if (!request.headers.get("content-type")?.startsWith("application/json")) return error("Send a JSON request.", 415);
  let input: unknown;
  try {
    input = JSON.parse(await request.text());
  } catch {
    return error("The request is not valid JSON.", 400);
  }
  const parsed = clearBody.safeParse(input);
  if (!parsed.success) return error("The request is not valid.", 400);
  try {
    await clearCredential(account.id);
    return NextResponse.json(await credentialStatus(account.id), { headers });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Kalshi credentials could not be removed.", 503);
  }
}
