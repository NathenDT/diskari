import { markets, newStrategy, type CommunityExample } from "./fixtures";
import { dollarUnits, sideQuote, type Market } from "./market";
import { defaultReplay } from "./replay";

export function tradingProfile(value: string | undefined) {
  if (!value || value === "public") return "public";
  if (value === "beta") return value;
  throw new Error("The trading profile must be public or beta.");
}

export const betaMarketLabel = "Synthetic event market";
export const betaRoundMs = 900_000;
export const betaTickMs = 10_000;
export const betaCloseMs = 840_000;
export const betaSettlementMs = 870_000;
export const betaLastTick = betaCloseMs / betaTickMs - 1;
export const betaStartingCash = Number(defaultReplay.cash) * dollarUnits;
export const betaFee = Number(defaultReplay.fee) * dollarUnits;

export const betaPromptExample = {
  label: "Buy YES and hold",
  description: "Try a rule that can fill on any round.",
  text: "Buy five YES contracts when the midpoint is at least 5¢. Cap each entry at $5.10, including fees. Hold to settlement.",
};

export const betaStrategyExample: CommunityExample = {
  id: "beta-buy-and-hold",
  creator: "diskari",
  category: "Starter",
  marketId: markets[0].id,
  strategy: {
    ...newStrategy,
    name: "Buy YES and hold",
    description: "Buy five YES contracts when the midpoint is at least 5¢, then hold to settlement.",
    contracts: 5,
    maxEntryCostCents: 510,
    entry: { match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: 5 }] },
  },
  comments: [],
};

export function betaMarket(round: number): Market & { settlement: NonNullable<Market["settlement"]> } {
  const start = round * betaRoundMs;
  const sample = markets[round % markets.length];
  const quotes = Array.from({ length: betaLastTick + 1 }, (_, tick) => {
    const index = Math.round(tick * (sample.quotes.length - 1) / betaLastTick);
    return { ...sample.quotes[index], time: start + tick * betaTickMs };
  });
  return {
    id: String(round),
    label: betaMarketLabel,
    context: "Paper trading",
    source: "synthetic",
    closeTime: start + betaCloseMs,
    settlement: { time: start + betaSettlementMs, outcome: sample.settlement!.outcome },
    quotes,
  };
}

export function betaMarketView(serverMs: number) {
  const round = Math.floor(serverMs / betaRoundMs);
  const start = round * betaRoundMs;
  const market = betaMarket(round);
  const elapsed = serverMs - start;
  const tick = Math.min(betaLastTick, Math.floor(elapsed / betaTickMs));
  const quote = market.quotes[tick];
  const phase = elapsed < betaCloseMs ? "open" : elapsed < betaSettlementMs ? "settling" : "settled";
  return {
    round, start, phase,
    canJoin: tick < betaLastTick - 1,
    nextOpen: start + betaRoundMs,
    remainingMs: (phase === "open" ? market.closeTime : phase === "settling" ? market.settlement.time : start + betaRoundMs) - serverMs,
    quoteTime: quote.time,
    yes: sideQuote(quote, "yes"),
    no: sideQuote(quote, "no"),
    outcome: phase === "settled" ? market.settlement.outcome : null,
  };
}
