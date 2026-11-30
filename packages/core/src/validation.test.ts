import { describe, expect, it } from "vitest";
import {
  blankImport, csvTemplate, formatFeedTime, formatMoney, formatUtcInput, importMarket, marketRange,
  markets, newStrategy, parseUtcInput, runReplay, starterStrategy, strategyChanges, strategySpec, toDraft,
} from "./index";

const details = { ...blankImport, label: "Quote history", closeTime: "2025-03-19T19:03" };
const firstRow = "2025-03-19T19:00:00Z,0.3200,0.3500,12";

describe("quote boundaries", () => {
  it.each([
    ["2025-03-19T19:00", "2025-03-19T19:00:00"],
    ["2025-03-19T19:00:00.123", "2025-03-19T19:00:00.123"],
    ["2025-03-19T12:00:00-07:00", "2025-03-19T19:00:00"],
  ])("normalizes %s to UTC", (input, expected) => {
    expect(formatUtcInput(parseUtcInput(input))).toBe(expected);
  });

  it.each([
    [csvTemplate.replace("timestamp", "time"), details, /template headers/],
    [csvTemplate.replace("yes_bid_dollars", "yes_ask_dollars"), details, /template headers/],
    [csvTemplate.split("\n").slice(0, 2).join("\n"), details, /2 to 20,000/],
    [csvTemplate.replace(firstRow, '"unterminated'), details, /Row 2/],
    [csvTemplate.replace(firstRow, firstRow.split(",").slice(0, 3).join(",")), details, /Row 2: Expected four values/],
    [csvTemplate.replace("19:00:00Z", "19:00:00"), details, /Row 2: Use an ISO timestamp/],
    [csvTemplate.replace("19:01:00Z", "19:00:00Z"), details, /Row 3: Timestamps must be unique/],
    [csvTemplate.replace("0.3200", "-0.3"), details, /Row 2: Use USD prices/],
    [csvTemplate.replace("0.3500", "abc"), details, /Row 2: Use USD prices/],
    [csvTemplate.replace("0.3500", "0.1"), details, /Row 2: Use USD prices/],
    [csvTemplate.replace("0.3500", "1.01"), details, /Row 2: Use USD prices/],
    [csvTemplate.replace(",12", ",-1"), details, /Row 2: Enter nonnegative/],
    [csvTemplate.replace(",12", ",1000000001"), details, /Row 2: Enter nonnegative/],
    [csvTemplate, { ...details, label: " " }, /market label/],
    [csvTemplate, { ...details, label: "x".repeat(81) }, /market label/],
    [csvTemplate, { ...details, closeTime: "invalid" }, /valid market close/],
    [csvTemplate, { ...details, closeTime: "2025-03-19T19:02" }, /Row 5: Quote time is after market close/],
    [csvTemplate, { ...details, outcome: "yes" }, /settlement outcome and a valid settlement time/],
    [csvTemplate, { ...details, outcome: "no", settlementTime: "2025-03-19T19:02" }, /at or after market close/],
    ["x".repeat(1_500_001), details, /under 1.5 MB/],
  ] as const)("rejects invalid history %#", (csv, input, message) => {
    expect(() => importMarket("csv", csv, input)).toThrow(message);
  });

  it("uses settlement or the final quote as the replay boundary", () => {
    const imported = importMarket("csv", csvTemplate, details);
    expect(marketRange(imported).to).toBe(Date.parse("2025-03-19T19:03Z"));
    const settled = importMarket("csv", csvTemplate, {
      ...details, outcome: "no", settlementTime: "2025-03-19T19:04",
    });
    expect(settled.settlement).toEqual({ outcome: "no", time: Date.parse("2025-03-19T19:04Z") });
    expect(marketRange(settled).to).toBe(settled.settlement?.time);
  });
});

it("reports each invalid strategy field and explains rule changes", () => {
  const invalid = strategySpec.safeParse({
    ...starterStrategy, name: " ", description: "x".repeat(281), contracts: 0,
    maxEntryCostCents: 10_000_001, cooldownMinutes: 0.5,
    entry: { match: "all", conditions: [] },
    exit: { match: "any", conditions: [{ signal: "midpoint", operator: "lt", value: 101 }] },
  });
  expect(invalid.error?.issues.map(({ path }) => path.join("."))).toEqual([
    "name", "description", "contracts", "maxEntryCostCents", "cooldownMinutes", "entry.conditions", "exit.conditions.0.value",
  ]);
  expect(strategyChanges(toDraft(starterStrategy), newStrategy)).toContainEqual({
    label: "Exit rules", before: "Match all · Midpoint ≥ 85¢", after: "Hold to settlement",
  });
});

it("validates replay options and settles losing contracts at zero", () => {
  const market = markets[0];
  const range = { ...marketRange(market), cash: 1_000_000, fee: 0 };
  expect(() => runReplay(starterStrategy, market, { ...range, to: range.from })).toThrow(/start time/);
  expect(() => runReplay(starterStrategy, market, { ...range, cash: 0 })).toThrow(/starting cash/);
  expect(() => runReplay(starterStrategy, market, { ...range, fee: 10_001 })).toThrow(/fee/);
  expect(() => runReplay(starterStrategy, market, { ...range, from: range.to, to: range.to + 1 })).toThrow(/no quotes/);

  const strategy = {
    ...newStrategy,
    entry: { match: "any", conditions: [
      { signal: "midpoint", operator: "gt", value: 100 },
      { signal: "spread", operator: "lt", value: 10 },
    ] },
  } satisfies typeof newStrategy;
  const result = runReplay(strategy, { ...market, settlement: { time: range.to, outcome: "no" } }, range);
  expect(result.trades.map(({ type }) => type)).toEqual(["entry", "settlement"]);
  expect(result.trades.at(-1)).toMatchObject({ price: 0, fee: 0 });
  expect(result.realizedPnl).toBeLessThan(0);
  expect(result.openPosition).toBeNull();
});

it("formats signed currency and feed times at their display boundaries", () => {
  expect(formatMoney(-123_456_780)).toBe("−$12,345.678");
  expect(formatMoney(123_456_780, true)).toBe("+$12,345.678");
  expect(formatMoney(0, true)).toBe("$0.00");
  const now = Date.parse("2025-03-20T00:00Z");
  expect(["invalid", "2025-03-20T00:00Z", "2025-03-19T23:59Z", "2025-03-19T23:00Z",
    "2025-03-19T00:00Z", "2025-03-13T00:00Z"].map((date) => formatFeedTime(date, now)))
    .toEqual(["", "now", "1m", "1h", "1d", "Mar 13"]);
});
