import OpenAI from "openai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OPTIONS, POST } from "../app/api/strategy-transcriptions/route";

const { create, account, profileMatches } = vi.hoisted(() => ({
  create: vi.fn(), account: vi.fn(), profileMatches: vi.fn(),
}));
vi.mock("../utils/trading-profile", async (importOriginal) => ({
  ...await importOriginal<typeof import("../utils/trading-profile")>(), tradingProfileMatchesDatabase: profileMatches,
}));
vi.mock("../utils/supabase/session", () => ({ readWorkspaceAccount: account }));
vi.mock("openai", async (importOriginal) => {
  const original = await importOriginal<typeof import("openai")>();
  return {
    ...original,
    default: class {
      static APIConnectionTimeoutError = original.default.APIConnectionTimeoutError;
      static RateLimitError = original.default.RateLimitError;
      audio = { transcriptions: { create } };
    },
  };
});

const url = "http://diskari.test/api/strategy-transcriptions";

function audioFile(bytes = "voice", type = "audio/webm;codecs=opus") {
  return new File([bytes], "strategy.webm", { type });
}

function request(file: File | null = audioFile(), headers: Record<string, string> = {}) {
  const body = new FormData();
  if (file) body.append("audio", file);
  return new Request(url, { method: "POST", headers: { host: "diskari.test", ...headers }, body });
}

async function expectError(input: Request, status: number, error: RegExp) {
  const response = await POST(input);
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: expect.stringMatching(error) });
}

beforeEach(() => {
  create.mockReset();
  account.mockReset().mockResolvedValue({ id: "account" });
  profileMatches.mockReset().mockResolvedValue(true);
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  vi.stubEnv("OPENAI_TRANSCRIBE_MODEL", "");
  vi.stubEnv("DISKARI_TRADING_PROFILE", "public");
});

describe("strategy transcription route", () => {
  it.each([
    ["malformed origin", request(undefined, { origin: "invalid" }), 403, /same API origin/],
    ["different origin", request(undefined, { origin: "https://another.test" }), 403, /same API origin/],
    ["different trading profile", request(undefined, { "x-diskari-trading-profile": "beta" }), 403, /different trading profile/],
    ["unsupported type", new Request(url, { method: "POST", headers: { host: "diskari.test", "content-type": "application/json" }, body: "{}" }), 415, /audio recording/],
    ["oversize content length", request(undefined, { "content-length": String(2_000_000 + 16_385) }), 413, /too large/],
    ["unsigned account", request(), 401, /Sign in/],
  ] as const)("rejects %s before using the SDK", async (_case, input, status, error) => {
    if (_case === "unsigned account") account.mockResolvedValueOnce(null);
    await expectError(input, status, error);
    expect(create).not.toHaveBeenCalled();
    if (_case === "unsigned account") expect(profileMatches).toHaveBeenCalledOnce();
    else expect(profileMatches).not.toHaveBeenCalled();
  });

  it("rejects an oversized or unsupported recording before using the SDK", async () => {
    await expectError(request(new File([new Uint8Array(2_000_001)], "strategy.webm", { type: "audio/webm" })), 413, /too large/);
    await expectError(request(new File(["notes"], "notes.txt", { type: "text/plain" })), 415, /not supported/);
    await expectError(request(new File([], "strategy.webm", { type: "audio/webm" })), 400, /audio recording/);
    expect(create).not.toHaveBeenCalled();
  });

  it("lets the user type when the server key is absent", async () => {
    vi.stubEnv("OPENAI_API_KEY", undefined);
    await expectError(request(), 503, /not configured/);
    expect(create).not.toHaveBeenCalled();
  });

  it("requires matching trading profiles before transcribing", async () => {
    profileMatches.mockResolvedValue(false);
    await expectError(request(), 503, /trading profiles/);
    expect(create).not.toHaveBeenCalled();
  });

  it("returns a transcript from the default model and passes the request signal", async () => {
    create.mockResolvedValue({ text: "  Buy the higher side.  " });
    const input = request(undefined, { origin: "http://diskari.test" });
    const response = await POST(input);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ text: "Buy the higher side." });
    expect(account).toHaveBeenCalledWith();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      model: "gpt-4o-mini-transcribe", language: "en", file: expect.objectContaining({ name: "strategy.webm" }),
    }), { signal: input.signal });
  });

  it("uses the configured transcription model for a signed-in bearer across origins", async () => {
    vi.stubEnv("OPENAI_TRANSCRIBE_MODEL", "test-transcribe");
    create.mockResolvedValue({ text: "Hold to settlement." });
    const response = await POST(request(audioFile("voice", "audio/mp4"), {
      authorization: "Bearer native-token", origin: "https://expo.test",
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "Hold to settlement." });
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(account).toHaveBeenCalledWith("native-token");
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      model: "test-transcribe", file: expect.objectContaining({ name: "strategy.m4a" }),
    }), expect.anything());
  });

  it("accepts an authenticated Expo beta request from another origin", async () => {
    vi.stubEnv("DISKARI_TRADING_PROFILE", "beta");
    create.mockResolvedValue({ text: "Buy YES and hold." });
    const response = await POST(request(undefined, {
      authorization: "Bearer native-token", origin: "https://expo.test", "x-diskari-trading-profile": "beta",
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.json()).toEqual({ text: "Buy YES and hold." });
    expect(account).toHaveBeenCalledWith("native-token");
    const options = OPTIONS();
    expect(options.status).toBe(204);
    expect(options.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("reports when the recording contains no speech", async () => {
    create.mockResolvedValue({ text: "   " });
    await expectError(request(), 422, /No speech was detected/);
  });

  it.each([
    ["timeout", new OpenAI.APIConnectionTimeoutError(), 504, /timed out/],
    ["rate limit", new OpenAI.RateLimitError(429, undefined, "Rate limited", new Headers()), 429, /request limit/],
    ["service failure", new Error("Upstream failed"), 502, /could not transcribe/],
  ] as const)("maps %s to a retryable response", async (_case, error, status, message) => {
    create.mockRejectedValue(error);
    await expectError(request(), status, message);
  });
});
