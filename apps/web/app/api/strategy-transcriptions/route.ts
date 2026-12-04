import { NextResponse } from "next/server";
import OpenAI, { toFile } from "openai";
import { readWorkspaceAccount } from "../../../utils/supabase/session";
import { tradingProfileMatchesDatabase, webTradingProfile } from "../../../utils/trading-profile";

export const runtime = "nodejs";

const maxBytes = 2_000_000;
const headers = { "Cache-Control": "no-store" };
const betaHeaders = {
  ...headers,
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Diskari-Trading-Profile",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const extensions = new Map([
  ["audio/webm", "webm"],
  ["audio/mp4", "m4a"],
  ["audio/m4a", "m4a"],
  ["audio/x-m4a", "m4a"],
  ["audio/mpeg", "mp3"],
  ["audio/wav", "wav"],
  ["audio/wave", "wav"],
  ["audio/x-wav", "wav"],
  ["audio/ogg", "ogg"],
]);

function mediaType(value: string) {
  return value.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: webTradingProfile() === "beta" ? betaHeaders : headers });
}

export async function POST(request: Request) {
  const beta = webTradingProfile() === "beta";
  const responseHeaders = beta ? betaHeaders : headers;
  const reply = (body: unknown) => NextResponse.json(body, { headers: responseHeaders });
  const error = (message: string, status: number) => NextResponse.json({ error: message }, { status, headers: responseHeaders });
  const requestedProfile = request.headers.get("x-diskari-trading-profile");
  if (requestedProfile && requestedProfile !== webTradingProfile()) return error("This API uses a different trading profile.", 403);
  const authorization = request.headers.get("authorization");
  const bearer = authorization?.match(/^Bearer (\S+)$/i)?.[1];
  // Browsers from other origins cannot spend the development server's model budget.
  const origin = request.headers.get("origin");
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== request.headers.get("host")) && !(beta && bearer)) {
    return error("Open Diskari at the same API origin.", 403);
  }
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) return error("Send an audio recording.", 415);
  if (Number(request.headers.get("content-length")) > maxBytes + 16_384) return error("The recording is too large.", 413);
  if (!await tradingProfileMatchesDatabase()) return error("The API and database trading profiles must match.", 503);
  const account = authorization ? bearer && await readWorkspaceAccount(bearer) : await readWorkspaceAccount();
  if (!account) return error("Sign in to speak a strategy.", 401);
  if (!process.env.OPENAI_API_KEY) return error("OpenAI is not configured. You can type the strategy instead.", 503);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return error("Diskari could not read that recording.", 400);
  }
  const audio = form.get("audio");
  if (!(audio instanceof File) || audio.size === 0) return error("Send an audio recording.", 400);
  if (audio.size > maxBytes) return error("The recording is too large.", 413);
  const type = mediaType(audio.type);
  const extension = extensions.get(type);
  if (!extension) return error("That recording format is not supported.", 415);

  try {
    const client = new OpenAI({ timeout: 25_000, maxRetries: 0 });
    const file = await toFile(audio, `strategy.${extension}`, { type });
    const transcript = await client.audio.transcriptions.create({
      file,
      model: process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-4o-mini-transcribe",
      language: "en",
    }, { signal: request.signal });
    const text = transcript.text.trim().replace(/\s+/g, " ").slice(0, 2000);
    if (!text) return error("No speech was detected.", 422);
    return reply({ text });
  } catch (cause) {
    if (cause instanceof OpenAI.APIConnectionTimeoutError) return error("The AI request timed out. Try again.", 504);
    if (cause instanceof OpenAI.RateLimitError) return error("The AI service is at its request limit. Try again later.", 429);
    return error("Diskari could not transcribe that recording. You can type the strategy instead.", 502);
  }
}
