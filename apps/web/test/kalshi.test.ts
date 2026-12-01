import { constants, generateKeyPairSync, verify } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as marketsGet } from "../app/api/kalshi/markets/route";
import { DELETE, GET, POST } from "../app/api/kalshi/credentials/route";
import { assertPrivateKey, decryptPrivateKey, encryptPrivateKey, signKalshiRequest } from "../utils/kalshi/crypto";
import { bookPrices, listedMarkets } from "../utils/kalshi/market";

const mocks = vi.hoisted(() => ({ account: vi.fn(), service: vi.fn() }));
vi.mock("../utils/supabase/session", () => ({ readWorkspaceAccount: mocks.account }));
vi.mock("../utils/supabase/service", () => ({ createServiceClient: mocks.service }));

const userId = "00000000-0000-4000-8000-000000000001";
const keyId = "a952bcbe-ec3b-4b5b-b8f9-11dae589608c";
const ed = generateKeyPairSync("ed25519");
const pem = ed.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

type Row = { user_id?: string; key_id: string; private_key: string };
function memory() {
  const users = new Map<string, Row>();
  return {
    users,
    from() {
      const filters: Record<string, unknown> = {};
      const api = {
        select() { return api; },
        eq(column: string, value: unknown) { filters[column] = value; return api; },
        maybeSingle() {
          return Promise.resolve({ data: users.get(String(filters.user_id)) ?? null, error: null });
        },
        upsert(row: Row) {
          users.set(String(row.user_id), row);
          return Promise.resolve({ error: null });
        },
        delete() {
          return { eq(_column: string, value: unknown) {
            users.delete(String(value));
            return Promise.resolve({ error: null });
          } };
        },
      };
      return api;
    },
  };
}

function request(path: string, method = "GET", body?: unknown) {
  return new Request(`http://diskari.test${path}`, {
    method,
    headers: { "content-type": "application/json", host: "diskari.test" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  mocks.account.mockResolvedValue({ id: userId, email: "tester@example.test" });
  mocks.service.mockReturnValue(memory());
  vi.stubEnv("KALSHI_SECRETS_KEY", "test-secret");
});

describe("Kalshi key storage", () => {
  it("encrypts a private key and signs with the key type", () => {
    expect(() => assertPrivateKey("not a key")).toThrow(/PEM format/);
    const stored = encryptPrivateKey(pem);
    expect(stored).not.toContain("PRIVATE KEY");
    expect(decryptPrivateKey(stored)).toBe(pem);
    const signature = signKalshiRequest(pem, "1000", "GET", "/trade-api/v2/markets");
    expect(verify(null, Buffer.from("1000GET/trade-api/v2/markets"), ed.publicKey, Buffer.from(signature, "base64"))).toBe(true);
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const rsaPem = rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const rsaSignature = signKalshiRequest(rsaPem, "1000", "GET", "/trade-api/v2/markets");
    expect(verify("sha256", Buffer.from("1000GET/trade-api/v2/markets"), {
      key: rsa.publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
    }, Buffer.from(rsaSignature, "base64"))).toBe(true);
  });

  it("rejects unsigned, oversized, and invalid key uploads", async () => {
    mocks.account.mockResolvedValueOnce(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(request("/api/kalshi/credentials", "POST", {}))).status).toBe(400);
    expect((await POST(request("/api/kalshi/credentials", "POST", { keyId, privateKey: "nope" }))).status).toBe(400);
    expect((await POST(request("/api/kalshi/credentials", "POST", { scope: "global", keyId, privateKey: pem }))).status).toBe(400);
    const oversized = request("/api/kalshi/credentials", "POST", { keyId, privateKey: pem });
    oversized.headers.set("content-length", "20000");
    expect((await POST(oversized)).status).toBe(413);
    mocks.service.mockReturnValueOnce(null);
    expect((await POST(request("/api/kalshi/credentials", "POST", { keyId, privateKey: pem }))).status).toBe(503);
  });

  it("stores a personal key without returning the private key", async () => {
    const client = memory();
    mocks.service.mockReturnValue(client);
    const saved = await POST(request("/api/kalshi/credentials", "POST", { keyId, privateKey: pem }));
    expect(saved.status).toBe(200);
    const text = await saved.text();
    expect(text).not.toContain("PRIVATE KEY");
    expect(JSON.parse(text).user).toEqual({ configured: true, keyId });
    expect(client.users.get(userId)?.private_key).not.toBe(pem);
    const cleared = await DELETE(request("/api/kalshi/credentials", "DELETE", {}));
    expect((await cleared.json()).user).toEqual({ configured: false, keyId: null });
    expect(client.users.has(userId)).toBe(false);
  });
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
});
