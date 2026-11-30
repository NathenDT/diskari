import { centUnits, dollarUnits, minuteMs, sideQuote, type Market } from "./market";
import { strategySpec, type Condition, type RuleGroup, type StrategySpec } from "./strategy";

export const defaultReplay: { cash: string; fee: string } = { cash: "1000", fee: "0.02" };
export type ReplayOptions = { from: number; to: number; cash: number; fee: number };
export type EquityPoint = { time: number; equity: number };
export type Trade = {
  type: "entry" | "exit" | "settlement";
  time: number;
  side: StrategySpec["side"];
  contracts: number;
  price: number;
  fee: number;
  realizedPnl?: number;
};
export type ReplayResult = {
  netPnl: number;
  realizedPnl: number;
  drawdown: number;
  endingEquity: number;
  equity: EquityPoint[];
  trades: Trade[];
  fillCount: number;
  openPosition: { contracts: number; mark: number; unrealizedPnl: number } | null;
};

const fiveMinutes = 5 * minuteMs;
const compare: Record<Condition["operator"], (a: number, b: number) => boolean> = {
  lte: (a, b) => a <= b,
  gte: (a, b) => a >= b,
  lt: (a, b) => a < b,
  gt: (a, b) => a > b,
};

export function runReplay(spec: StrategySpec, market: Market, options: ReplayOptions): ReplayResult {
  const strategy = strategySpec.parse(spec);
  const { from, to, cash: startingCash, fee } = options;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) throw new Error("Choose a start time before the end time.");
  if (!Number.isSafeInteger(startingCash) || startingCash <= 0 || startingCash > 1_000_000 * dollarUnits) {
    throw new Error("Enter starting cash above $0 and up to $1,000,000.");
  }
  if (!Number.isSafeInteger(fee) || fee < 0 || fee > dollarUnits) throw new Error("Enter a fee from $0 to $1 per contract.");

  const validatedQuotes = market.quotes;
  const quotes = validatedQuotes.filter((quote) => quote.time <= to);
  if (!quotes.some((quote) => quote.time >= from)) throw new Error("The selected range has no quotes.");
  let cash = startingCash;
  let peak = cash;
  let drawdown = 0;
  let realizedPnl = 0;
  let mark = 0;
  let position: { cost: number; contracts: number } | null = null;
  let pending: "entry" | "exit" | null = null;
  let reenterAfter = -Infinity;
  let trailingVolume = 0;
  let baselineIndex = -1;
  const trades: Trade[] = [];
  const equity: EquityPoint[] = [{ time: from, equity: cash }];

  function recordEquity(time: number, value: number) {
    peak = Math.max(peak, value);
    drawdown = Math.max(drawdown, peak - value);
    if (equity[equity.length - 1].time === time) equity[equity.length - 1] = { time, equity: value };
    else equity.push({ time, equity: value });
  }

  for (let index = 0; index < quotes.length; index++) {
    const quote = quotes[index];
    const time = quote.time;
    trailingVolume += quote.volume;
    while (baselineIndex + 1 < index && quotes[baselineIndex + 1].time <= time - fiveMinutes) {
      baselineIndex++;
      trailingVolume -= quotes[baselineIndex].volume;
    }
    if (time < from) continue;

    const { bid, ask } = sideQuote(quote, strategy.side);
    mark = bid;
    const orderFee = fee * strategy.contracts;
    if (time < market.closeTime) {
      if (pending === "entry") {
        const cost = ask * strategy.contracts + orderFee;
        if (cost <= cash && cost <= strategy.maxEntryCostCents * centUnits) {
          position = { cost, contracts: strategy.contracts };
          cash -= cost;
          trades.push({ type: "entry", time, side: strategy.side, contracts: position.contracts, price: ask, fee: orderFee });
        }
      }
      if (pending === "exit" && position) {
        const proceeds = bid * position.contracts - orderFee;
        const pnl = proceeds - position.cost;
        cash += proceeds;
        realizedPnl += pnl;
        trades.push({ type: "exit", time, side: strategy.side, contracts: position.contracts, price: bid, fee: orderFee, realizedPnl: pnl });
        position = null;
        reenterAfter = time + strategy.cooldownMinutes * minuteMs;
      }
    }
    pending = null;
    recordEquity(time, cash + (position?.contracts ?? 0) * mark);
    if (time >= market.closeTime) continue;

    const baseline = baselineIndex < 0 ? undefined : sideQuote(quotes[baselineIndex], strategy.side);
    const midpoint = (bid + ask) / 2;
    const values: Record<Condition["signal"], number | undefined> = {
      midpoint: midpoint / centUnits,
      spread: (ask - bid) / centUnits,
      priceChange5m: baseline ? (midpoint - (baseline.bid + baseline.ask) / 2) / centUnits : undefined,
      volume5m: baseline ? trailingVolume : undefined,
      minutesToClose: (market.closeTime - time) / minuteMs,
    };
    const meets = (group: RuleGroup) => {
      const check = ({ signal, operator, value }: Condition) => {
        const observed = values[signal];
        return observed !== undefined && compare[operator](observed, value);
      };
      return group.match === "all" ? group.conditions.every(check) : group.conditions.some(check);
    };
    if (position) {
      if (strategy.exit && meets(strategy.exit)) pending = "exit";
    } else if (time >= reenterAfter && meets(strategy.entry)) pending = "entry";
  }

  if (position && market.settlement && market.settlement.time <= to) {
    const price = market.settlement.outcome === strategy.side ? dollarUnits : 0;
    const proceeds = price * position.contracts;
    const pnl = proceeds - position.cost;
    cash += proceeds;
    realizedPnl += pnl;
    trades.push({ type: "settlement", time: market.settlement.time, side: strategy.side, contracts: position.contracts, price, fee: 0, realizedPnl: pnl });
    position = null;
    recordEquity(market.settlement.time, cash);
  }
  const endingEquity = cash + (position?.contracts ?? 0) * mark;
  if (equity[equity.length - 1].time < to) recordEquity(to, endingEquity);
  return {
    netPnl: endingEquity - startingCash,
    realizedPnl,
    drawdown,
    endingEquity,
    equity,
    trades,
    fillCount: trades.filter((trade) => trade.type !== "settlement").length,
    openPosition: position ? { contracts: position.contracts, mark, unrealizedPnl: endingEquity - cash - position.cost } : null,
  };
}
