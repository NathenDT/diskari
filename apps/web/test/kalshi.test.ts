import { newStrategy, seriesReplayResult, type KalshiReplaySummary, type KalshiTarget, type StrategySpec } from "@diskari/core";
import { constants, generateKeyPairSync, verify } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OPTIONS as replayOptions, POST as replayPost } from "../app/api/kalshi/replay/route";
import { GET as marketsGet, OPTIONS as marketsOptions } from "../app/api/kalshi/markets/route";
import { assertPrivateKey, signKalshiRequest } from "../utils/kalshi/crypto";
import { chooseKalshiTarget, resolveTarget } from "../utils/kalshi/targets";
import { bookPrices, listedMarkets } from "../utils/kalshi/market";

const mocks = vi.hoisted(() => ({ account: vi.fn() }));
vi.mock("../utils/supabase/session", () => ({ readWorkspaceAccount: mocks.account }));

const userId = "00000000-0000-4000-8000-000000000001";
const keyId = "a952bcbe-ec3b-4b5b-b8f9-11dae589608c";
const ed = generateKeyPairSync("ed25519");
const pem = ed.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

function request(path: string, method = "GET", body?: unknown, headers?: Record<string, string>) {
  return new Request(`http://diskari.test${path}`, {
    method,
    headers: { "content-type": "application/json", host: "diskari.test", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  mocks.account.mockResolvedValue({ id: userId, email: "tester@example.test" });
});

it("blocks every exchange endpoint in the beta before calling the account or exchange services", async () => {
  vi.stubEnv("DISKARI_TRADING_PROFILE", "beta");
  vi.stubGlobal("fetch", vi.fn());
  mocks.account.mockClear();
  expect((await replayPost(request("/api/kalshi/replay", "POST", {}))).status).toBe(410);
  expect((await marketsGet(request("/api/kalshi/markets?target=KXBTC15M"))).status).toBe(410);
  expect((await marketsGet(request("/api/kalshi/markets?ticker=KXBTC15M-OLD"))).status).toBe(410);
  expect(marketsOptions().status).toBe(410);
  expect(replayOptions().status).toBe(410);
  expect(mocks.account).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

describe("Kalshi app key", () => {
  it("validates the app key and signs with the key type", () => {
    expect(() => assertPrivateKey("not a key")).toThrow(/PEM format/);
    const signature = signKalshiRequest(pem, "1000", "GET", "/trade-api/v2/markets");
    expect(verify(null, Buffer.from("1000GET/trade-api/v2/markets"), ed.publicKey, Buffer.from(signature, "base64"))).toBe(true);
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const rsaPem = rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const rsaSignature = signKalshiRequest(rsaPem, "1000", "GET", "/trade-api/v2/markets");
    expect(verify("sha256", Buffer.from("1000GET/trade-api/v2/markets"), {
      key: rsa.publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
    }, Buffer.from(rsaSignature, "base64"))).toBe(true);
  });
});

it("validates the Expo bearer before processing replay input", async () => {
  const path = "/api/kalshi/replay";
  const origin = { origin: "https://expo.test" };
  const auth = { ...origin, authorization: "Bearer expo-token" };
  expect(replayOptions().headers.get("access-control-allow-headers")).toContain("Authorization");
  expect((await replayPost(request(path, "POST", {}, origin))).status).toBe(403);
  mocks.account.mockResolvedValueOnce(null);
  expect((await replayPost(request(path, "POST", {}, auth))).status).toBe(401);
  const invalidInput = await replayPost(request(path, "POST", {}, auth));
  expect(invalidInput.status).toBe(400);
  expect(invalidInput.headers.get("access-control-allow-origin")).toBe("*");
  expect(mocks.account).toHaveBeenLastCalledWith("expo-token");
});

describe("Kalshi market route", () => {
  const close = new Date(Date.now() + 2 * 60_000).toISOString();
  const settledClose = "2025-03-19T19:15:00Z";
  const calls: string[] = [];
  const candle = (minute: number, bid: string, ask: string) => ({
    end_period_ts: Math.floor(Date.parse("2025-03-19T19:00:00Z") / 1000) + minute * 60,
    yes_bid: { close_dollars: bid }, yes_ask: { close_dollars: ask }, volume_fp: "1.00",
  });

  function kalshi(url: string) {
    calls.push(url);
    if (url.includes("series_ticker=KXHIGHNY") && url.includes("status=open")) {
      return { markets: [{ ticker: "KXHIGHNY-LIVE", series_ticker: "KXHIGHNY", title: "NYC high", close_time: close, yes_bid_dollars: "0.3000", yes_ask_dollars: "0.3400" }] };
    }
    if (url.includes("status=open")) return { markets: [{ ticker: "KXBTC15M-LIVE", series_ticker: "KXBTC15M", title: "Bitcoin up", close_time: close, yes_bid_dollars: "0.4500", yes_ask_dollars: "0.4700" }] };
    if (url.includes("status=settled")) return { markets: [{ ticker: "KXBTC15M-OLD", series_ticker: "KXBTC15M", title: "Bitcoin earlier", close_time: settledClose, result: "yes" }] };
    if (url.includes("/orderbook")) return { orderbook_fp: { yes_dollars: [["0.9600", "10.00"]], no_dollars: [["0.0200", "5.00"]] } };
    if (url.includes("/candlesticks")) return { candlesticks: [candle(13, "0.4000", "0.4200"), candle(14, "0.9000", "0.9300")] };
    if (url.includes("/markets/KXHIGHNY-25DEC01-T45")) {
      return { market: { ticker: "KXHIGHNY-25DEC01-T45", series_ticker: "KXHIGHNY", title: "NYC high", close_time: "2025-12-01T23:00:00Z", open_time: "2025-01-01T00:00:00Z", result: "no" } };
    }
    if (url.includes("/markets/KXBTC15M-OLD")) return { market: { ticker: "KXBTC15M-OLD", series_ticker: "KXBTC15M", title: "Bitcoin earlier", close_time: settledClose, result: "yes" } };
    return {};
  }

  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = kalshi(url);
      return Response.json(body, { status: Object.keys(body).length ? 200 : 404 });
    }));
  });

  it("lets the signed-in Expo app look up a public target across origins", async () => {
    const preflight = marketsOptions();
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(preflight.headers.get("Access-Control-Allow-Headers")).toBe("Authorization");
    const input = request("/api/kalshi/markets?target=kxbtc15m");
    input.headers.set("Authorization", "Bearer diskari-session");
    const publicRequest = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      series: { ticker: "KXBTC15M", title: "Bitcoin 15-minute" },
    }));
    vi.stubGlobal("fetch", publicRequest);
    const response = await marketsGet(input);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.json()).toMatchObject({ target: { kind: "series", ticker: "KXBTC15M" } });
    expect(mocks.account).toHaveBeenCalledWith("diskari-session");
    expect(new Headers(publicRequest.mock.calls[0][1]?.headers).has("KALSHI-ACCESS-KEY")).toBe(false);

    mocks.account.mockResolvedValueOnce(null);
    const rejected = await marketsGet(input);
    expect(rejected.status).toBe(401);
    expect(rejected.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(publicRequest).toHaveBeenCalledTimes(1);
  });

  it("loads any series and reads history from that market's series", async () => {
    expect((await marketsGet(request("/api/kalshi/markets"))).status).toBe(200);
    expect(await (await marketsGet(request("/api/kalshi/markets"))).json()).toEqual({ configured: false });
    vi.stubEnv("KALSHI_ACCESS_KEY_ID", keyId);
    vi.stubEnv("KALSHI_PRIVATE_KEY", pem);
    expect(await (await marketsGet(request("/api/kalshi/markets"))).json()).toMatchObject({ configured: true, current: null, recent: [] });
    const snapshot = await (await marketsGet(request("/api/kalshi/markets?series=kxbtc15m"))).json();
    expect(snapshot).toMatchObject({ series: "KXBTC15M", current: { ticker: "KXBTC15M-LIVE", yesBid: 9600, yesAsk: 9800 } });
    expect(snapshot.current.signal).toBeUndefined();
    expect(snapshot.recent[0]).toMatchObject({ ticker: "KXBTC15M-OLD", result: "yes" });
    const weather = await (await marketsGet(request("/api/kalshi/markets?series=KXHIGHNY"))).json();
    expect(weather.current).toMatchObject({ ticker: "KXHIGHNY-LIVE", title: "NYC high" });
    const history = await (await marketsGet(request("/api/kalshi/markets?ticker=KXBTC15M-OLD"))).json();
    expect(history.market.quotes).toHaveLength(2);
    expect(history.market.context).toBe("Kalshi");
    expect(calls.some((url) => url.includes("/series/KXBTC15M/") && url.includes("period_interval=1"))).toBe(true);
    await marketsGet(request("/api/kalshi/markets?ticker=KXHIGHNY-25DEC01-T45"));
    expect(calls.some((url) => url.includes("/series/KXHIGHNY/") && url.includes("period_interval=60"))).toBe(true);
    expect((await marketsGet(request("/api/kalshi/markets?ticker=bad ticker"))).status).toBe(400);
    expect(listedMarkets({ markets: [{ ticker: 1 }] })).toEqual([]);
    expect(() => listedMarkets({})).toThrow(/unexpected market list/);
    expect(bookPrices({ orderbook_fp: { yes_dollars: [], no_dollars: [] } })).toBeNull();
  });

  it("accepts bearer tokens for series and history, and returns CORS headers on errors", async () => {
    const get = (query: string, authorization: string) => {
      const input = request(`/api/kalshi/markets?${query}`);
      input.headers.set("Authorization", authorization);
      return marketsGet(input);
    };
    const unconfigured = await get("series=KXBTC15M", "Bearer diskari-session");
    expect(await unconfigured.json()).toEqual({ configured: false });
    expect(unconfigured.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(mocks.account).toHaveBeenLastCalledWith("diskari-session");

    vi.stubEnv("KALSHI_ACCESS_KEY_ID", keyId);
    vi.stubEnv("KALSHI_PRIVATE_KEY", pem);
    const authorized = await get("ticker=KXBTC15M-OLD", "Bearer diskari-session");
    expect(await authorized.json()).toMatchObject({ market: { source: "kalshi" } });
    expect(authorized.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(mocks.account).toHaveBeenLastCalledWith("diskari-session");
    expect(await (await get("series=KXBTC15M", "Bearer diskari-session")).json()).toMatchObject({ series: "KXBTC15M" });

    mocks.account.mockResolvedValueOnce(null);
    const invalid = await get("ticker=KXBTC15M-OLD", "Bearer invalid");
    expect(invalid.status).toBe(401);
    expect(invalid.headers.get("Access-Control-Allow-Origin")).toBe("*");
    mocks.account.mockClear();
    const malformed = await get("series=KXBTC15M", "Basic invalid");
    expect(malformed.status).toBe(401);
    expect(mocks.account).not.toHaveBeenCalled();

    const unavailable = await get("ticker=MISSING", "Bearer diskari-session");
    expect(unavailable.status).toBe(502);
    expect(unavailable.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});

const btc: KalshiTarget = { kind: "series", ticker: "KXBTC15M", title: "Bitcoin 15-minute" };
const oldMarket: KalshiTarget = { kind: "market", ticker: "KXBTC15M-ARCHIVED", title: "Archived Bitcoin" };
const simulated: StrategySpec = {
  ...newStrategy, side: "yes", contracts: 2, maxEntryCostCents: 1000,
  entry: { match: "all", conditions: [{ signal: "midpoint", operator: "lte", value: 50 }] }, exit: null,
};
const closeTime = Date.parse("2025-03-19T19:15:00Z");
const quoteTime = (minutes: number) => closeTime + minutes * 60_000;
function record(ticker: string, settled = true, age = 0) {
  return {
    ticker, title: ticker, series_ticker: btc.ticker, market_type: "binary",
    open_time: "2024-01-01T00:00:00Z",
    close_time: new Date(quoteTime(-age)).toISOString(),
    settlement_ts: settled ? new Date(quoteTime(-age + 1)).toISOString() : null,
    status: settled ? "finalized" : "determined", result: settled ? "yes" : "no",
  };
}
function candles(archived: boolean, age = 0) {
  return { candlesticks: [-2, -1, 0].map((offset) => {
    const time = quoteTime(offset - age) / 1000;
    return archived
      ? { end_period_ts: time, yes_bid: { close: "0.3800" }, yes_ask: { close: "0.4000" }, volume: "3.00" }
      : { end_period_ts: time, yes_bid: { close_dollars: "0.3800" }, yes_ask: { close_dollars: "0.4000" }, volume_fp: "3.00" };
  }) };
}

describe("Kalshi chat targets and replay", () => {
  function replay(target: KalshiTarget = btc, strategy: StrategySpec = simulated) {
    return replayPost(request("/api/kalshi/replay", "POST", { target, strategy }));
  }

  beforeEach(() => {
    vi.stubEnv("KALSHI_ACCESS_KEY_ID", keyId);
    vi.stubEnv("KALSHI_PRIVATE_KEY", pem);
  });

  it("verifies exact and named targets and returns plausible catalog choices", async () => {
    const source = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/series/KXBTC15M")) return Response.json({ series: btc });
      if (path.endsWith("/series")) return Response.json({ series: [
        { ticker: "KXHIGHTOR", title: "Toronto daily high temperature" },
        { ticker: "KXLOWTOR", title: "Toronto daily low temperature" },
        { title: "Broken entry" },
      ] });
      if (path.endsWith("/historical/markets/KXBTC15M-ARCHIVED")) {
        return Response.json({ market: { ...record(oldMarket.ticker), title: oldMarket.title } });
      }
      return new Response(null, { status: 404 });
    });
    const credential = { privateKey: pem, keyId };
    expect(await resolveTarget({ kind: "name", query: "Bitcoin 15 minute market" }, credential, source)).toEqual([btc]);
    expect(await resolveTarget({ kind: "name", query: "kxbtc15m" }, credential, source)).toEqual([btc]);
    expect(await resolveTarget({ kind: "name", query: "Bitcoin (KXBTC15M)" }, credential, source)).toEqual([btc]);
    expect(await resolveTarget({ kind: "name", query: oldMarket.ticker }, credential, source)).toEqual([oldMarket]);
    expect(await resolveTarget({ kind: "name", query: "Toronto daily temperature" }, credential, source)).toMatchObject([
      { kind: "series", ticker: "KXHIGHTOR" }, { kind: "series", ticker: "KXLOWTOR" },
    ]);
    expect(await resolveTarget({ kind: "name", query: "Toronto daily high temperature" }, credential, source)).toMatchObject([{ ticker: "KXHIGHTOR" }]);
    expect(await resolveTarget({ kind: "ticker", query: "kxbtc15m-archived" }, credential, source)).toEqual([oldMarket]);
    expect(await resolveTarget({ kind: "ticker", query: "bad ticker" }, credential, source)).toEqual([]);
    expect(await resolveTarget({ kind: "name", query: "Unknown title" }, credential, source)).toEqual([]);
    const toronto = await resolveTarget({ kind: "name", query: "Toronto daily temperature" }, credential, source);
    expect(chooseKalshiTarget(toronto, "Toronto daily high")).toMatchObject({ ticker: "KXHIGHTOR" });
    expect(chooseKalshiTarget(toronto, "Toronto")).toMatchObject({ ticker: "KXHIGHTOR" });
  });

  it("verifies a manually entered ticker without loading a quote history", async () => {
    const source = vi.fn<typeof fetch>(async (input) => new URL(String(input)).pathname.endsWith("/series/KXBTC15M")
      ? Response.json({ series: btc }) : new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", source);
    const verified = await marketsGet(request("/api/kalshi/markets?target=kxbtc15m"));
    expect(verified.status).toBe(200);
    expect(await verified.json()).toEqual({ target: btc });
    expect(source).toHaveBeenCalledTimes(1);

    expect((await marketsGet(request("/api/kalshi/markets?target=kxbad"))).status).toBe(404);
    expect((await marketsGet(request("/api/kalshi/markets?target=bad%20ticker"))).status).toBe(400);
  });

  it("uses fresh and archived candles for a series and reports partial results deterministically", async () => {
    const normal = "KXBTC15M-RECENT";
    const missing = "KXBTC15M-NODATA";
    const source = vi.fn<typeof fetch>(async (input) => {
      const { pathname, searchParams } = new URL(String(input));
      if (pathname.endsWith("/historical/markets")) {
        return Response.json({ markets: [{ ...record(oldMarket.ticker, true, 100), result: "no" }] });
      }
      if (pathname.endsWith("/markets")) return Response.json({ markets: [record(missing, true, 5), record(normal)] });
      expect(searchParams.get("period_interval")).toBe("1");
      expect(Number(searchParams.get("end_ts")) - Number(searchParams.get("start_ts"))).toBe(4000 * 60);
      if (pathname.includes(missing)) return Response.json({ candlesticks: [] });
      return Response.json(candles(pathname.includes("/historical/"), pathname.includes(oldMarket.ticker) ? 100 : 0));
    });
    vi.stubGlobal("fetch", source);
    const first = await replay();
    expect(first.status).toBe(200);
    const summary = await first.json() as KalshiReplaySummary;
    expect(await (await replay()).json()).toEqual(summary);
    expect(summary.skipped).toEqual([{ ticker: missing, reason: expect.stringMatching(/enough quotes/) }]);
    expect(summary.markets).toMatchObject([
      { ticker: normal, from: quoteTime(-2), to: quoteTime(1), netPnl: 11600, fills: 1, trades: [
        { type: "entry", time: quoteTime(-1), side: "yes", contracts: 2 },
        { type: "settlement", time: quoteTime(1), side: "yes", contracts: 2 },
      ] },
      { ticker: oldMarket.ticker, outcome: "no", netPnl: -8400, fills: 1 },
    ]);
    expect(summary.markets.reduce((sum, market) => sum + market.netPnl, 0)).toBe(3200);
  });

  it("replays a single archived ticker and distinguishes zero fills from no history", async () => {
    let settled = true;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.includes("/historical/") && path.endsWith("/candlesticks")) return Response.json(candles(true));
      if (path.includes("/historical/")) return Response.json({ market: record(oldMarket.ticker, settled) });
      return new Response(null, { status: 404 });
    }));
    const strategy = { ...simulated, maxEntryCostCents: 1 };
    expect(await (await replay(oldMarket, strategy)).json()).toMatchObject({
      markets: [{ ticker: oldMarket.ticker, netPnl: 0, fills: 0 }], skipped: [],
    });
    settled = false;
    expect(await (await replay(oldMarket)).json()).toMatchObject({
      markets: [], skipped: [{ reason: expect.stringMatching(/no settled/) }],
    });
  });

  it("bounds the most recent sample and retries candle reads after archival", async () => {
    const listings = Array.from({ length: 7 }, (_, index) => record(`KXBTC15M-${index}`, true, index * 10)).reverse();
    const source = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/markets")) return Response.json({ markets: listings });
      if (path.includes("/historical/")) return Response.json(candles(true));
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", source);
    const result = await (await replay()).json() as KalshiReplaySummary;
    const tickers = [...result.markets, ...result.skipped].map(({ ticker }) => ticker).sort();
    expect(tickers).toEqual(["KXBTC15M-0", "KXBTC15M-1", "KXBTC15M-2", "KXBTC15M-3", "KXBTC15M-4"]);
    expect(source.mock.calls.filter(([input]) => String(input).includes("/historical/markets/"))).toHaveLength(5);
  });

  it("replays a six-hour window with one shared candle batch for both strategies", async () => {
    vi.stubEnv("KALSHI_ACCESS_KEY_ID", "");
    vi.spyOn(Date, "now").mockReturnValue(quoteTime(2));
    const listings = Array.from({ length: 8 }, (_, index) => record(`KXBTC15M-${index}`, true, index * 15));
    const source = vi.fn<typeof fetch>(async (input) => {
      const { pathname, searchParams } = new URL(String(input));
      if (pathname.endsWith("/markets")) {
        expect(Object.fromEntries(searchParams)).toMatchObject({
          series_ticker: btc.ticker, status: "settled", min_close_ts: String(quoteTime(2 - 360) / 1000 + 1),
          max_close_ts: String(quoteTime(2) / 1000),
        });
        return Response.json({ cursor: "", markets: [
          ...listings, listings[0], record("KXBTC15M-OUTSIDE", true, 360), record("KXBTC15M-UNSETTLED", false),
        ] });
      }
      expect(pathname).toMatch(/\/markets\/candlesticks$/);
      expect(searchParams.get("market_tickers")?.split(",")).toEqual(listings.map(({ ticker }) => ticker).reverse());
      expect(searchParams.get("period_interval")).toBe("1");
      return Response.json({ markets: listings.slice(0, 7).map(({ ticker }, index) => ({
        market_ticker: ticker, ...candles(false, index * 15),
      })) });
    });
    vi.stubGlobal("fetch", source);
    const body = { hours: 6, strategy: simulated, original: { ...simulated, maxEntryCostCents: 1 } };
    const first = await replayPost(request("/api/kalshi/replay", "POST", body));
    expect(first.status).toBe(200);
    const summary = seriesReplayResult.parse(await first.json());
    expect(source).toHaveBeenCalledTimes(2);
    expect(summary.window).toEqual({ from: quoteTime(2 - 360), to: quoteTime(2) });
    expect(summary.assumptions).toMatchObject({ cash: 10_000_000, fee: 200, candleMinutes: 1 });
    expect(summary.skipped).toEqual([{ ticker: "KXBTC15M-7", reason: expect.stringMatching(/enough quotes/) }]);
    expect(summary.markets).toHaveLength(7);
    expect(summary.markets.at(-1)).toEqual({
      ticker: "KXBTC15M-0", quotes: { from: quoteTime(-2), to: quoteTime(-1) }, candles: 2, expectedCandles: 14,
      volume: 6, edited: { netPnl: 11600, fills: 1, drawdown: 800 }, original: { netPnl: 0, fills: 0, drawdown: 0 },
    });
    expect(await (await replayPost(request("/api/kalshi/replay", "POST", body))).json()).toEqual(summary);
    expect((await replayPost(request("/api/kalshi/replay", "POST", { ...body, hours: 24 }))).status).toBe(400);
  });

  it("distinguishes an empty close window from an incomplete market listing", async () => {
    const source = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ markets: [] }))
      .mockResolvedValueOnce(Response.json({ markets: [], cursor: "next" }));
    vi.stubGlobal("fetch", source);
    const body = { hours: 3, strategy: simulated };
    const empty = await replayPost(request("/api/kalshi/replay", "POST", body));
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({ markets: [], skipped: [] });
    expect(source).toHaveBeenCalledTimes(1);
    expect((await replayPost(request("/api/kalshi/replay", "POST", body))).status).toBe(502);
  });

  it("rejects unauthorized, malformed, or unconfigured requests and maps upstream failures", async () => {
    mocks.account.mockResolvedValueOnce(null);
    expect((await replay()).status).toBe(401);
    expect((await replay(btc, { ...simulated, contracts: 0 })).status).toBe(400);
    const malformed = new Request("http://diskari.test/api/kalshi/replay", {
      method: "POST", body: "{", headers: { "content-type": "application/json" },
    });
    expect((await replayPost(malformed)).status).toBe(400);
    vi.stubEnv("KALSHI_ACCESS_KEY_ID", "");
    expect((await replay()).status).toBe(503);
    vi.stubEnv("KALSHI_ACCESS_KEY_ID", keyId);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 429 })));
    const upstream = await replay();
    expect(upstream.status).toBe(502);
    expect(upstream.headers.get("cache-control")).toBe("no-store");
  });
});
