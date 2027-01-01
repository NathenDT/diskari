import { kalshiPublicBase, newStrategy } from "@diskari/core";
import OpenAI from "openai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/strategy-proposals/route";

const { parse, account, resolve, profileMatches, plan } = vi.hoisted(() => ({
  parse: vi.fn(), account: vi.fn(), resolve: vi.fn(), profileMatches: vi.fn(), plan: vi.fn(),
}));
vi.mock("../utils/trading-profile", async (importOriginal) => ({
  ...await importOriginal<typeof import("../utils/trading-profile")>(), tradingProfileMatchesDatabase: profileMatches,
}));
vi.mock("../utils/supabase/session", () => ({ readWorkspaceAccount: account }));
vi.mock("../utils/kalshi/targets", async (importOriginal) => ({
  ...await importOriginal<typeof import("../utils/kalshi/targets")>(),
  resolveTarget: resolve,
}));
vi.mock("../utils/supabase/account-plan", () => ({ readRequestPlan: plan }));
vi.mock("openai", async (importOriginal) => {
  const { default: SDK } = await importOriginal<typeof import("openai")>();
  return {
    default: class {
      static APIConnectionTimeoutError = SDK.APIConnectionTimeoutError;
      static RateLimitError = SDK.RateLimitError;
      responses = { parse };
    },
  };
});

const url = "http://diskari.test/api/strategy-proposals";
const validInput = { prompt: "  Use the NO side  ", currentStrategy: newStrategy };
function request(body = JSON.stringify(validInput), headers: Record<string, string> = {}) {
  return new Request(url, { method: "POST", headers: { "content-type": "application/json", host: "diskari.test", ...headers }, body });
}

async function expectError(input: Request, status: number, error: RegExp) {
  const response = await POST(input);
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: expect.stringMatching(error) });
}

beforeEach(() => {
  parse.mockReset();
  resolve.mockReset();
  account.mockReset().mockResolvedValue({ id: "account" });
  plan.mockReset().mockResolvedValue({ role: "admin", activePlan: null });
  profileMatches.mockReset().mockResolvedValue(true);
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  vi.stubEnv("OPENAI_MODEL", "");
});

it("uses fixed synthetic context for an authenticated Expo beta request", async () => {
  vi.stubEnv("DISKARI_TRADING_PROFILE", "beta");
  const betaRequest = { authorization: "Bearer native-token", origin: "https://expo.test", "x-diskari-trading-profile": "beta" };
  parse.mockResolvedValue({ output_parsed: { result: { type: "proposal", strategy: { ...newStrategy, agent: { brief: "Weigh the print.", minEdgeCents: 8 } }, explanation: "Buy YES and hold." } } });
  const response = await POST(request(undefined, betaRequest));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ strategy: { agent: null } });
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  expect(account).toHaveBeenCalledWith("native-token");
  expect(parse).toHaveBeenCalledWith(expect.objectContaining({ instructions: expect.stringContaining("shared Synthetic event market") }), expect.anything());
  expect(resolve).not.toHaveBeenCalled();

  parse.mockClear();
  await expectError(request(JSON.stringify({ ...validInput, kalshi: { currentTarget: null } }), betaRequest), 400, /Synthetic event market/);
  profileMatches.mockResolvedValue(false);
  await expectError(request(undefined, betaRequest), 503, /trading profiles/);
  expect(parse).not.toHaveBeenCalled();
  expect(resolve).not.toHaveBeenCalled();
});

it("allows an authenticated Expo browser to request a Kalshi proposal", async () => {
  const body = JSON.stringify({ ...validInput, kalshi: { currentTarget: null } });
  const expo = { origin: "https://expo.test", authorization: "Bearer expo-token" };
  account.mockResolvedValueOnce(null);
  await expectError(request(body, expo), 401, /Sign in to create a Kalshi strategy/);
  expect(parse).not.toHaveBeenCalled();
  parse.mockResolvedValue({ output_parsed: { result: { type: "proposal", strategy: newStrategy, explanation: "Buy at your threshold." }, target: null } });
  const response = await POST(request(body, expo));
  expect(response.status).toBe(200);
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  expect(account).toHaveBeenLastCalledWith("expo-token");
});

describe("strategy proposal route", () => {
  it.each([
    ["malformed origin", request(undefined, { origin: "invalid" }), 403, /same API origin/],
    ["different origin", request(undefined, { origin: "https://another.test" }), 403, /same API origin/],
    ["unsupported type", request("text", { "content-type": "text/plain" }), 415, /JSON request/],
    ["oversize content length", request(undefined, { "content-length": "16385" }), 413, /too large/],
    ["oversize body", request(" ".repeat(16385)), 413, /too large/],
    ["malformed JSON", request("{"), 400, /not valid JSON/],
    ["invalid prompt", request(JSON.stringify({ prompt: " " })), 400, /expected string to have >=1/],
  ] as const)("rejects %s before using the SDK", async (_case, input, status, error) => {
    await expectError(input, status, error);
    expect(parse).not.toHaveBeenCalled();
  });

  it("allows manual editing when the server key is absent", async () => {
    vi.stubEnv("OPENAI_API_KEY", undefined);
    await expectError(request(), 503, /not configured/);
    expect(parse).not.toHaveBeenCalled();
  });

  it("returns supported rules and passes the request signal to the SDK", async () => {
    const result = { type: "proposal", strategy: { ...newStrategy, side: "no", agent: { brief: "Weigh the print.", minEdgeCents: 8 } }, explanation: "Changed the side." };
    parse.mockResolvedValue({ output_parsed: { result } });
    const input = request(undefined, { origin: "http://diskari.test" });
    const response = await POST(input);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(result);
    expect(parse).toHaveBeenCalledWith(expect.objectContaining({
      model: "gpt-6-luna", store: false, input: JSON.stringify({ ...validInput, prompt: "Use the NO side" }),
    }), { signal: input.signal });
  });

  it("returns a clarification using the configured model", async () => {
    vi.stubEnv("OPENAI_MODEL", "test-model");
    const result = { type: "clarification", question: "What price?", options: [] };
    parse.mockResolvedValue({ output_parsed: { result } });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
    expect(parse).toHaveBeenCalledWith(expect.objectContaining({ model: "test-model" }), expect.anything());
  });

  it("keeps up to four short clarification choices", async () => {
    parse.mockResolvedValue({ output_parsed: { result: {
      type: "clarification",
      question: "Which side?",
      options: [" YES ", "", "NO", "x".repeat(81), "Hold", "Extra"],
    } } });
    const response = await POST(request());
    expect(await response.json()).toEqual({ type: "clarification", question: "Which side?", options: ["YES", "NO", "Hold", "Extra"] });
  });

  it.each([
    ["missing output", null, /no complete proposal/],
    ["blank question", { type: "clarification", question: " ", options: [] }, /invalid clarification/],
    ["overlong question", { type: "clarification", question: "a".repeat(601), options: [] }, /invalid clarification/],
    ["invalid rules", { type: "proposal", strategy: { ...newStrategy, contracts: 0 }, explanation: "Change" }, /outside the supported parameters/],
    ["blank explanation", { type: "proposal", strategy: newStrategy, explanation: "" }, /outside the supported parameters/],
    ["overlong explanation", { type: "proposal", strategy: newStrategy, explanation: "a".repeat(601) }, /outside the supported parameters/],
  ] as const)("rejects %s from the model", async (_case, result, message) => {
    parse.mockResolvedValue({ output_parsed: result ? { result } : null });
    await expectError(request(), 422, message);
  });

  it.each([
    ["timeout", new OpenAI.APIConnectionTimeoutError(), 504, /timed out/],
    ["rate limit", new OpenAI.RateLimitError(429, undefined, "Rate limited", new Headers()), 429, /request limit/],
    ["service failure", new Error("Upstream failed"), 502, /could not generate/],
  ] as const)("maps %s to a retryable response", async (_case, error, status, message) => {
    parse.mockRejectedValue(error);
    await expectError(request(), status, message);
  });
});

describe("Kalshi proposal mode", () => {
  const kalshiInput = JSON.stringify({ ...validInput, kalshi: { currentTarget: null } });
  const result = { type: "proposal", strategy: newStrategy, explanation: "Use the requested series." };
  const intent = { kind: "name", query: "Bitcoin 15 minutes" };
  const target = { kind: "series", title: "Bitcoin 15-minute", ticker: "KXBTC15M" };

  beforeEach(() => {
    parse.mockResolvedValue({ output_parsed: { result, target: intent } });
  });

  it("returns a title based on the first message even when clarifying", async () => {
    parse.mockResolvedValueOnce({ output_parsed: {
      result: { type: "clarification", question: "Which side?", options: ["YES", "NO"] },
      target: null, chatTitle: "  Bitcoin Threshold  ",
    } });
    const opening = JSON.stringify({ ...validInput, kalshi: { currentTarget: null, nameChat: true } });
    expect(await (await POST(request(opening))).json()).toMatchObject({
      type: "clarification", question: "Which side?", chatTitle: "Bitcoin Threshold",
    });
  });

  it("requires an account before asking the model for Kalshi targets", async () => {
    account.mockResolvedValueOnce(null);
    await expectError(request(kalshiInput), 401, /Sign in/);
    expect(parse).not.toHaveBeenCalled();
  });

  it("returns only a server-verified Kalshi target", async () => {
    resolve.mockResolvedValueOnce([target]);
    expect(await (await POST(request(kalshiInput))).json()).toEqual({ ...result, kalshiTarget: target });
    expect(resolve).toHaveBeenCalledWith(intent, undefined);
  });

  it.each([
    ["web", { origin: "http://diskari.test" }],
    ["Expo", { origin: "https://expo.test", authorization: "Bearer expo-token" }],
  ] as const)("looks up Bitcoin 15-minute markets from the %s chat without asking for a ticker", async (_client, headers) => {
    const { resolveTarget } = await vi.importActual<typeof import("../utils/kalshi/targets")>("../utils/kalshi/targets");
    resolve.mockImplementationOnce(resolveTarget);
    parse.mockResolvedValueOnce({ output_parsed: { result, target: { kind: "name", query: "Bitcoin 15-minute markets" } } });
    const series = { ticker: target.ticker, title: "BTC 15 min" };
    const seriesUrl = `${kalshiPublicBase}/series/${series.ticker}`;
    const source = vi.fn<typeof fetch>(async (url) => url === seriesUrl
      ? Response.json({ series }) : Response.json({ series: [series] }));
    vi.stubGlobal("fetch", source);
    const body = JSON.stringify({
      prompt: "In Bitcoin 15-minute markets, buy five contracts on the higher side at a midpoint of 95¢ or more in the last 2.5 minutes. Hold to settlement.",
      currentStrategy: null,
      kalshi: { currentTarget: null },
    });

    const response = await POST(request(body, headers));
    expect(await response.json()).toEqual({ ...result, kalshiTarget: { kind: "series", ...series } });
    expect(source).toHaveBeenCalledExactlyOnceWith(seriesUrl, expect.anything());
  });

  it("chooses the closest series and asks for a ticker only when nothing matches", async () => {
    resolve.mockResolvedValueOnce([target, { ...target, title: "Bitcoin hourly", ticker: "KXBTC" }]).mockResolvedValueOnce([]);
    expect(await (await POST(request(kalshiInput))).json()).toMatchObject({ kalshiTarget: target });
    expect(await (await POST(request(kalshiInput))).json()).toMatchObject({
      type: "clarification", question: expect.stringMatching(/exact Kalshi market or series ticker/), options: [],
    });
  });

  it("keeps an agent proposal for an admin or the 10-bot plan and removes it otherwise", async () => {
    const result = { type: "proposal", strategy: { ...newStrategy, agent: { brief: "Weigh the print.", minEdgeCents: 8 } }, explanation: "Judge the event." };
    parse.mockResolvedValue({ output_parsed: { result } });
    expect(await (await POST(request())).json()).toMatchObject({ strategy: { agent: result.strategy.agent } });
    plan.mockResolvedValueOnce({ role: "member", activePlan: "ten_bots" });
    expect(await (await POST(request())).json()).toMatchObject({ strategy: { agent: result.strategy.agent } });
    plan.mockResolvedValue({ role: "member", activePlan: "five_bots" });
    expect(await (await POST(request())).json()).toMatchObject({ strategy: { agent: null } });
    expect(parse).toHaveBeenCalledWith(expect.objectContaining({
      instructions: expect.stringContaining("This account does not include the agent"),
    }), expect.anything());
  });

  it("returns editable rules when verifying the target fails", async () => {
    resolve.mockRejectedValue(new Error("Temporary failure"));
    expect(await (await POST(request(kalshiInput))).json()).toMatchObject({ ...result, kalshiIssue: expect.stringMatching(/couldn’t verify/) });
    const withTarget = JSON.stringify({ ...validInput, kalshi: { currentTarget: target } });
    expect(await (await POST(request(withTarget))).json()).toMatchObject({ ...result, kalshiIssue: expect.stringMatching(/keep its current target/) });
  });
});
