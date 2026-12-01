import { NextResponse } from "next/server";
import { z } from "zod";
import { readWorkspaceAccount } from "../../../../utils/supabase/session";
import { assertPrivateKey } from "../../../../utils/kalshi/crypto";
import { clearCredential, credentialStatus, saveCredential } from "../../../../utils/kalshi/store";

export const runtime = "nodejs";

const keyId = z.uuid();
const saveBody = z.strictObject({
  keyId,
  privateKey: z.string().max(12_000),
});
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
  return account ?? error("Sign in to save a Kalshi key.", 401);
}

export async function GET() {
  const account = await readWorkspaceAccount();
  if (!account) return error("Sign in to save a Kalshi key.", 401);
  try {
    return NextResponse.json(await credentialStatus(account.id), { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Kalshi credentials could not be read.", 503);
  }
}

export async function POST(request: Request) {
  const account = await accountOrError(request);
  if (account instanceof Response) return account;
  if (!request.headers.get("content-type")?.startsWith("application/json")) return error("Send a JSON request.", 415);
  if (Number(request.headers.get("content-length")) > 16_384) return error("The request is too large.", 413);
  const body = await request.text();
  if (body.length > 16_384) return error("The request is too large.", 413);
  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    return error("The request is not valid JSON.", 400);
  }
  const parsed = saveBody.safeParse(input);
  if (!parsed.success) return error("Enter a Kalshi key id and private key.", 400);
  try {
    const privateKey = assertPrivateKey(parsed.data.privateKey);
    await saveCredential(account.id, parsed.data.keyId, privateKey);
    return NextResponse.json(await credentialStatus(account.id), { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Kalshi credentials could not be saved.";
    const status = message.includes("PEM") || message.includes("Ed25519") ? 400 : 503;
    return error(message, status);
  }
}

export async function DELETE(request: Request) {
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
