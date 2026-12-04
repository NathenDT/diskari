import { describe, expect, it } from "vitest";
import {
  appendQuote, btc15mStrategy, csvTemplate, dollarUnits, dollarUnitsFromText, favoriteSide, formatUtcInput,
  importMarket, marketFromCandles, marketRange, minuteMs, paperTimes, parseDraft, parseUtcInput, priceUnits,
  quotesFromCandles, runReplay, starterStrategy, strategyChanges, strategySpec, toDraft, type Market, type StrategySpec,
} from "./index";

const start = Date.parse("2025-03-19T19:00:00Z");
const timestamp = (minutes: number) => start + minutes * minuteMs;
const spec: StrategySpec = {
  ...starterStrategy,
  contracts: 2,
  maxEntryCostCents: 100,
  cooldownMinutes: 0,
  entry: { match: "all", conditions: [{ signal: "midpoint", operator: "lte", value: 35 }] },
  exit: { match: "any", conditions: [{ signal: "midpoint", operator: "gte", value: 40 }] },
};
const market: Market = {
  id: "test-market", label: "Test market", source: "synthetic", context: "Test", closeTime: timestamp(4),
  quotes: [[2400, 2600], [2800, 3000], [4100, 4300], [4500, 4700]]
    .map(([yesBid, yesAsk], index) => ({ time: timestamp(index), yesBid, yesAsk, volume: 10 })),
};
const options = { from: start, to: timestamp(3), cash: 20 * dollarUnits, fee: 200 };

describe("historical replay", () => {
  it("uses next-quote asks and bids, charges both fees and produces deterministic results", () => {
    const result = runReplay(spec, market, options);
    expect(result.trades).toEqual([
      { time: timestamp(1), type: "entry", side: "yes", contracts: 2, price: 3000, fee: 400 },
      { time: timestamp(3), type: "exit", side: "yes", contracts: 2, price: 4500, fee: 400, realizedPnl: 2200 },
    ]);
    expect(result).toMatchObject({ netPnl: 2200, realizedPnl: 2200, drawdown: 800, openPosition: null });
    expect(runReplay(spec, market, options)).toEqual(result);
  });

  it("includes entry fees in both the cash and per-entry cost limits", () => {
    expect(runReplay({ ...spec, maxEntryCostCents: 63 }, market, options).trades).toHaveLength(0);
    expect(runReplay(spec, market, { ...options, cash: 6399 }).trades).toHaveLength(0);
    expect(runReplay(spec, market, { ...options, cash: 6400 }).trades[0]?.type).toBe("entry");
  });

  it("derives NO prices, marks an open position, and settles only at the supplied time", () => {
    const noMarket: Market = {
      ...market, closeTime: timestamp(2), settlement: { time: timestamp(3), outcome: "no" },
      quotes: [
        { time: timestamp(0), yesBid: 6500, yesAsk: 6700, volume: 50 },
        { time: timestamp(1), yesBid: 6000, yesAsk: 6300, volume: 50 },
      ],
    };
    const strategy = { ...spec, side: "no", exit: null } as const;
    const unfinished = runReplay(strategy, noMarket, { ...options, to: timestamp(2) });
    expect(unfinished.trades[0]).toMatchObject({ time: timestamp(1), side: "no", price: 4000 });
    expect(unfinished).toMatchObject({ realizedPnl: 0, netPnl: -1000, openPosition: { contracts: 2, mark: 3700, unrealizedPnl: -1000 } });
    const settled = runReplay(strategy, noMarket, options);
    expect(settled.trades[1]).toMatchObject({ type: "settlement", time: timestamp(3), price: 10000, fee: 0 });
    expect(settled).toMatchObject({ netPnl: 11600, realizedPnl: 11600, fillCount: 1, openPosition: null });
  });

  it("does not place entries or exits beyond the replay range or at market close", () => {
    const settleLater = runReplay(spec, { ...market, closeTime: timestamp(3) }, options);
    expect(settleLater.trades.map(({ type }) => type)).toEqual(["entry"]);
    const beforeNextQuote = runReplay(spec, market, { ...options, to: timestamp(1) - 1 });
    expect(beforeNextQuote.trades).toHaveLength(0);
  });

  it("uses pre-range history for signals without placing orders before the selected start", () => {
    const longer: Market = {
      ...market,
      closeTime: timestamp(7),
      quotes: Array.from({ length: 7 }, (_, index) => ({
        time: timestamp(index), yesBid: 2400 + index * 100, yesAsk: 2600 + index * 100,
        volume: index === 0 ? 500 : 10,
      })),
    };
    const strategy: StrategySpec = {
      ...spec, exit: null, entry: { match: "all", conditions: [
        { signal: "priceChange5m", operator: "gte", value: 5 },
        { signal: "volume5m", operator: "lte", value: 50 },
      ] },
    };
    const result = runReplay(strategy, longer, { ...options, from: timestamp(5), to: timestamp(6) });
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].time).toBe(timestamp(6));
  });

  it("matches a full replay at the last paper time when settlement is after the last quote", () => {
    const settled: Market = {
      ...market, closeTime: timestamp(2), settlement: { time: timestamp(3), outcome: "no" },
      quotes: [
        { time: timestamp(0), yesBid: 6500, yesAsk: 6700, volume: 50 },
        { time: timestamp(1), yesBid: 6000, yesAsk: 6300, volume: 50 },
      ],
    };
    const strategy = { ...spec, side: "no" as const, exit: null };
    const times = paperTimes(settled);
    expect(times).toEqual([timestamp(0) + 1, timestamp(1), timestamp(3)]);
    expect(times.at(-1)).toBe(marketRange(settled).to);
    const stepped = runReplay(strategy, settled, { from: settled.quotes[0].time, to: times.at(-1)!, cash: options.cash, fee: options.fee });
    expect(stepped).toEqual(runReplay(strategy, settled, options));
  });

  it("enforces cooldown after exiting even when the entry is immediately eligible again", () => {
    const longer: Market = {
      ...market, closeTime: timestamp(9),
      quotes: Array.from({ length: 9 }, (_, index) => ({ time: timestamp(index), yesBid: 3000, yesAsk: 3200, volume: 1 })),
    };
    const strategy: StrategySpec = {
      ...spec, cooldownMinutes: 3,
      exit: { match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: 30 }] },
    };
    const result = runReplay(strategy, longer, { ...options, to: timestamp(8) });
    expect(result.trades.map((trade) => [trade.type, trade.time])).toEqual([
      ["entry", timestamp(1)], ["exit", timestamp(2)], ["entry", timestamp(6)], ["exit", timestamp(7)],
    ]);
  });
});

const details = { label: "Uploaded market", closeTime: "2025-03-19T19:04:00", settlementTime: "", outcome: "" } as const;

describe("higher-priced side", () => {
  const close = timestamp(10);
  function window(prices: [number, number][], outcome?: "yes" | "no"): Market {
    return {
      id: "btc-window", label: "BTC 15m", source: "kalshi", context: "Kalshi", closeTime: close,
      quotes: prices.map(([yesBid, yesAsk], index) => ({ time: timestamp(index), yesBid, yesAsk, volume: 1 })),
      settlement: outcome ? { time: close, outcome } : undefined,
    };
  }

  it("buys the side above 95¢ only inside the last 2.5 minutes", () => {
    const quiet = Array.from({ length: 8 }, () => [5000, 5200] as [number, number]);
    const market = window([...quiet, [9600, 9800], [9600, 9800], [9700, 9900]]);
    const bought = runReplay(btc15mStrategy, market, { from: timestamp(0), to: close, cash: 100 * dollarUnits, fee: 0 });
    expect(bought.trades[0]).toMatchObject({ type: "entry", side: "yes", time: timestamp(9), price: 9800 });
    const early = window([...quiet, [9600, 9800]]);
    early.closeTime = timestamp(8);
    expect(runReplay(btc15mStrategy, early, { from: timestamp(0), to: timestamp(8), cash: 100 * dollarUnits, fee: 0 }).trades).toHaveLength(0);
  });

  it("buys NO when that side is the one above 95¢ and prefers the higher midpoint when both match", () => {
    const noMarket = window([[200, 400], [200, 400], [200, 400]]);
    noMarket.closeTime = timestamp(2);
    const boughtNo = runReplay(btc15mStrategy, noMarket, { from: timestamp(0), to: timestamp(2), cash: 100 * dollarUnits, fee: 0 });
    expect(boughtNo.trades[0]).toMatchObject({ side: "no", price: 9800 });

    const either: StrategySpec = {
      ...btc15mStrategy,
      entry: { match: "all", conditions: [{ signal: "spread", operator: "lte", value: 3 }] },
    };
    const yesLeads = runReplay(either, window([[7000, 7200], [7000, 7200]]), { from: timestamp(0), to: timestamp(2), cash: 100 * dollarUnits, fee: 0 });
    expect(yesLeads.trades[0]?.side).toBe("yes");
    const noLeads = runReplay(either, window([[2000, 2200], [2000, 2200]]), { from: timestamp(0), to: timestamp(2), cash: 100 * dollarUnits, fee: 0 });
    expect(noLeads.trades[0]?.side).toBe("no");
  });
});

describe("Kalshi candlesticks", () => {
  const candle = (minute: number, bid: string, ask: string, volume = "3.00") => ({
    end_period_ts: (start + minute * minuteMs) / 1000,
    yes_bid: { close_dollars: bid },
    yes_ask: { close_dollars: ask },
    volume_fp: volume,
  });

  it("maps close prices into quotes and keeps the latest duplicate minute", () => {
    expect(dollarUnitsFromText("0.96005")).toBe(9601);
    expect(favoriteSide(9600, 9800, 2)).toBe("yes");
    expect(favoriteSide(200, 400, 2)).toBe("no");
    expect(favoriteSide(9600, 9800, 3)).toBeNull();
    const quotes = quotesFromCandles([
      candle(1, "0.4500", "0.4700", "2.50"),
      { end_period_ts: "bad" },
      candle(1, "0.4600", "0.4800", "4.00"),
      candle(2, "0.5000", "0.4000"),
      candle(2, "0.9100", "0.9300", "1.00"),
    ]);
    expect(quotes).toEqual([
      { time: timestamp(1), yesBid: 4600, yesAsk: 4800, volume: 4 },
      { time: timestamp(2), yesBid: 9100, yesAsk: 9300, volume: 1 },
    ]);
    const market = marketFromCandles({
      ticker: "KXBTC15M-TEST", title: "Bitcoin up", closeTime: timestamp(2), outcome: "yes", candles: [
        candle(1, "0.4500", "0.4700"), candle(2, "0.9100", "0.9300"), candle(3, "0.9900", "1.0000"),
      ],
    });
    expect(market.quotes).toHaveLength(2);
    expect(market.settlement).toEqual({ time: timestamp(2), outcome: "yes" });
    expect(appendQuote(market, { time: timestamp(2), yesBid: 9500, yesAsk: 9700, volume: 0 }).quotes[1].yesBid).toBe(9500);
    expect(() => quotesFromCandles([candle(1, "0.1000", "0.2000")])).toThrow(/enough quotes/);
  });
});

describe("quote imports and strategy validation", () => {
  it("reads the CSV template and preserves fractional timestamps and prices", () => {
    const csv = csvTemplate.replace("19:00:00Z,0.3200", "19:00:00.235Z,0.3207");
    const imported = importMarket("upload", csv, details);
    expect(imported.quotes[0]).toEqual({ time: start + 235, yesBid: 3207, yesAsk: 3500, volume: 12 });
    expect(parseUtcInput(formatUtcInput(imported.quotes[0].time))).toBe(start + 235);
    expect(priceUnits(".0001")).toBe(1);
    expect(parseUtcInput("2025-03-19T19:04")).toBe(timestamp(4));
  });

  it.each([
    ["duplicate timestamp", csvTemplate.replace("19:01:00Z", "19:00:00Z"), "Row 3: Timestamps"],
    ["out-of-order timestamp", csvTemplate.replace("19:01:00Z", "18:59:00Z"), "Row 3: Timestamps"],
    ["crossed book", csvTemplate.replace("0.3200,0.3500", "0.3600,0.3500"), "Row 2: Use USD prices"],
    ["after close", csvTemplate.replace("19:03:00Z", "19:05:00Z"), "Row 5: Quote time"],
    ["bad timestamp", csvTemplate.replace("2025-03-19T19:00:00Z", "2025-02-31T19:00:00Z"), "Row 2: Use an ISO timestamp"],
  ])("rejects a %s", (_name, csv, message) => {
    expect(() => importMarket("upload", csv, details)).toThrow(message);
  });

  it("rejects unsupported strategies and distinguishes a zero threshold from an empty field", () => {
    const draft = toDraft(spec);
    draft.contracts = "";
    expect(parseDraft(draft).success).toBe(false);
    expect(strategySpec.safeParse({ ...spec, contracts: 1.5 }).success).toBe(false);
    expect(strategyChanges(draft, { ...spec, entry: { match: "all", conditions: [{ signal: "volume5m", operator: "gte", value: 0 }] } }))
      .toContainEqual({ label: "Entry rules", before: "Match all · Midpoint ≤ 35¢", after: "Match all · 5-min volume ≥ 0 contracts" });
  });
});
