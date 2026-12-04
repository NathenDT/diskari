import {
  betaFee, betaLastTick, betaMarket, betaMarketView, betaRoundMs, betaStartingCash, betaTickMs, newStrategy, runReplay,
  type StrategySpec,
} from "@diskari/core";
import { describe, expect, it } from "vitest";
import { advanceBetaRun, type BetaClaim } from "./beta";

const round = 2_000_001;
const start = round * betaRoundMs;
const market = betaMarket(round);
const entry = { match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: 5 }] } as const;
const qualifying: StrategySpec = {
  ...newStrategy, side: "yes", contracts: 5, maxEntryCostCents: 510,
  entry: { ...entry, conditions: [...entry.conditions] }, exit: null,
};

function claim(strategy: StrategySpec, next_tick = 1, as_of_ms = market.settlement.time): BetaClaim {
  return { id: "run", round, strategy, next_tick, as_of_ms, state: null };
}

describe("shared beta market", () => {
  it("uses UTC boundaries, rotates prices, and closes enrollment before the last fill window", () => {
    expect(betaMarketView(start + 818_000)).toMatchObject({ round, canJoin: true, phase: "open" });
    expect(betaMarketView(start + 820_000)).toMatchObject({ canJoin: false, phase: "open" });
    expect(betaMarketView(start + 840_000)).toMatchObject({ phase: "settling", outcome: null });
    expect(betaMarketView(start + 870_000)).toMatchObject({ phase: "settled", outcome: market.settlement.outcome });
    expect(betaMarketView(start + betaRoundMs)).toMatchObject({ round: round + 1, canJoin: true, phase: "open" });
    expect(betaMarket(round + 1).quotes[0].yesBid).not.toBe(market.quotes[0].yesBid);
  });

  it("shares the quote path but runs only from the next eligible tick", () => {
    const asOf = start + 45 * betaTickMs;
    const earlier = advanceBetaRun(claim(qualifying, 1, asOf));
    const later = advanceBetaRun(claim(qualifying, 40, asOf));
    expect(earlier.fills[0]).toMatchObject({ tick: 2, trade: { price: market.quotes[2].yesAsk, time: start + 2 * betaTickMs } });
    expect(later.fills[0]).toMatchObject({ tick: 41, trade: { price: market.quotes[41].yesAsk, time: start + 41 * betaTickMs } });
    expect(betaMarketView(asOf).yes.ask).toBe(market.quotes[45].yesAsk);
  });
});

describe("beta worker replay", () => {
  it("preserves a signal across a restart and catches up to the same fills and settlement", () => {
    const input = claim(qualifying);
    const partial = advanceBetaRun({ ...input, as_of_ms: start + betaTickMs });
    expect(partial.fills).toEqual([]);
    const resumed = advanceBetaRun({ ...input, next_tick: partial.tick, state: JSON.parse(JSON.stringify(partial.state)) });
    expect(resumed).toEqual(advanceBetaRun(input));
    expect(resumed.fills).toMatchObject([
      { tick: 2, trade: { type: "entry", fee: 5 * betaFee, trigger: {
        time: start + betaTickMs, match: "all", conditions: [{ observed: expect.any(Number), value: 5 }],
      } } },
      { tick: betaLastTick + 1, trade: { type: "settlement" }, cash_after: resumed.state.cash },
    ]);
    const replay = runReplay(qualifying, market, {
      cash: betaStartingCash, fee: betaFee, from: start + betaTickMs, to: market.settlement.time,
    });
    expect(resumed.state.cash).toBe(replay.endingEquity);
  });

  it("explains matched conditions for exits and settles without a position after an exit", () => {
    const strategy: StrategySpec = {
      ...qualifying, cooldownMinutes: 30,
      exit: { match: "any", conditions: [
        { signal: "midpoint", operator: "gt", value: 99 },
        { signal: "minutesToClose", operator: "lt", value: 14 },
      ] },
    };
    const run = advanceBetaRun(claim(strategy));
    expect(run.fills.map(({ trade }) => trade.type)).toEqual(["entry", "exit"]);
    expect(run.fills[1].trade.trigger).toEqual({
      time: start + 2 * betaTickMs, match: "any",
      conditions: [{ signal: "minutesToClose", operator: "lt", value: 14, observed: expect.any(Number) }],
    });
    expect(run.outcome).toBe(market.settlement.outcome);
    expect(run.state.position).toBeNull();
  });

  it("warms up five-minute rules for a late join and completes a no-fill run", () => {
    const strategy: StrategySpec = {
      ...qualifying,
      entry: { match: "all", conditions: [{ signal: "volume5m", operator: "gt", value: 0 }] },
    };
    const late = advanceBetaRun(claim(strategy, 40));
    expect(late.fills[0].trade.trigger).toMatchObject({
      time: start + 40 * betaTickMs, conditions: [{ signal: "volume5m", observed: expect.any(Number) }],
    });
    const empty = advanceBetaRun(claim({ ...strategy, entry: {
      match: "all", conditions: [{ signal: "midpoint", operator: "gt", value: 100 }],
    } }));
    expect(empty).toMatchObject({ outcome: market.settlement.outcome, fills: [], state: { cash: betaStartingCash } });
  });
});
