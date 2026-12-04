import { NextResponse } from "next/server";
import { z } from "zod";
import { readWorkspaceAccount } from "../../../../utils/supabase/session";
import { clearCredential, credentialStatus } from "../../../../utils/kalshi/store";
import { publicTradingAvailable } from "../../../../utils/trading-profile";

export const runtime = "nodejs";

const clearBody = z.strictObject({});

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return !origin || (URL.canParse(origin) && new URL(origin).host === request.headers.get("host"));
}

async function accountOrError(request: Request) {
  if (!sameOrigin(request)) return error("Open Diskari at the same API origin.", 403);
  const account = await readWorkspaceAccount();
  return account ?? error("Sign in to manage your saved Kalshi key.", 401);
}

export async function GET() {
  if (!await publicTradingAvailable()) return error("Kalshi connections are unavailable.", 410);
  const account = await readWorkspaceAccount();
  if (!account) return error("Sign in to manage your saved Kalshi key.", 401);
  try {
    return NextResponse.json(await credentialStatus(account.id), { headers: { "Cache-Control": "no-store" } });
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
    return NextResponse.json(await credentialStatus(account.id), { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Kalshi credentials could not be removed.", 503);
  }
}
