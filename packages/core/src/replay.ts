import { decideAgent, type AgentForecast } from "./agent";
import { centUnits, dollarUnits, minuteMs, sideQuote, type Market, type Quote } from "./market";
import { strategySpec, type Condition, type ContractSide, type RuleGroup, type StrategySpec } from "./strategy";

export const defaultReplay = { cash: "1000", fee: "0.02" };

export type ReplayOptions = { from: number; to: number; cash: number; fee: number };
export type EquityPoint = { time: number; equity: number };
export type TradeTrigger = {
  time: number;
  match: RuleGroup["match"];
  conditions: (Condition & { observed: number })[];
  rationale?: string;
};
export type Trade = {
  type: "entry" | "exit" | "settlement";
  time: number;
  side: ContractSide;
  contracts: number;
  price: number;
  fee: number;
  realizedPnl?: number;
  trigger?: TradeTrigger;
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

export type PaperTradeState = {
  cash: number;
  realizedPnl: number;
  mark: number;
  position: { cost: number; contracts: number; side: ContractSide } | null;
  pending: (({ kind: "entry"; side: ContractSide } | { kind: "exit" }) & { trigger?: TradeTrigger }) | null;
  reenterAfter: number | null;
};

export function startPaperTrading(cash: number): PaperTradeState {
  return { cash, realizedPnl: 0, mark: 0, position: null, pending: null, reenterAfter: null };
}

export function paperEquity(state: PaperTradeState) {
  return state.cash + (state.position?.contracts ?? 0) * state.mark;
}

export function advancePaperTrading(
  state: PaperTradeState,
  strategy: StrategySpec,
  quote: Quote,
  closeTime: number,
  fee: number,
  baselineQuote?: Quote,
  trailingVolume?: number,
  explain = false,
  forecast?: AgentForecast | null,
): Trade | null {
  const { time } = quote;
  let trade: Trade | null = null;
  const orderFee = fee * strategy.contracts;
  if (time < closeTime) {
    if (state.pending?.kind === "entry") {
      const ask = sideQuote(quote, state.pending.side).ask;
      const cost = ask * strategy.contracts + orderFee;
      if (cost <= state.cash && cost <= strategy.maxEntryCostCents * centUnits) {
        state.position = { cost, contracts: strategy.contracts, side: state.pending.side };
        state.cash -= cost;
        trade = { type: "entry", time, side: state.pending.side, contracts: state.position.contracts, price: ask, fee: orderFee };
      }
    }
    if (state.pending?.kind === "exit" && state.position) {
      const bid = sideQuote(quote, state.position.side).bid;
      const proceeds = bid * state.position.contracts - orderFee;
      const pnl = proceeds - state.position.cost;
      state.cash += proceeds;
      state.realizedPnl += pnl;
      trade = { type: "exit", time, side: state.position.side, contracts: state.position.contracts, price: bid, fee: orderFee, realizedPnl: pnl };
      state.position = null;
      state.reenterAfter = time + strategy.cooldownMinutes * minuteMs;
    }
  }
  if (trade && state.pending?.trigger) trade.trigger = state.pending.trigger;
  state.pending = null;
  const markedSide = state.position?.side ?? (strategy.side === "higher" ? "yes" : strategy.side);
  state.mark = sideQuote(quote, markedSide).bid;
  if (time >= closeTime) return trade;
  if (strategy.agent && forecast !== undefined) {
    if (forecast) {
      const yesMidpointCents = (quote.yesBid + quote.yesAsk) / 2 / centUnits;
      const decision = decideAgent(strategy, forecast, yesMidpointCents, state.position?.side ?? null);
      const trigger: TradeTrigger = { time, match: "all", conditions: [], rationale: forecast.rationale };
      if (decision.kind === "exit" && state.position) state.pending = { kind: "exit", trigger };
      if (decision.kind === "enter" && !state.position && (state.reenterAfter === null || time >= state.reenterAfter)) {
        state.pending = { kind: "entry", side: decision.side, trigger };
      }
    }
    return trade;
  }

  const valuesFor = (side: ContractSide) => {
    const { bid, ask } = sideQuote(quote, side);
    const midpoint = (bid + ask) / 2;
    const baseline = baselineQuote ? sideQuote(baselineQuote, side) : undefined;
    const values: Record<Condition["signal"], number | undefined> = {
      midpoint: midpoint / centUnits,
      spread: (ask - bid) / centUnits,
      priceChange5m: baseline ? (midpoint - (baseline.bid + baseline.ask) / 2) / centUnits : undefined,
      volume5m: trailingVolume,
      minutesToClose: (closeTime - time) / minuteMs,
    };
    return values;
  };
  const meets = (group: RuleGroup, side: ContractSide) => {
    const values = valuesFor(side);
    const check = ({ signal, operator, value }: Condition) => {
      const observed = values[signal];
      return observed !== undefined && compare[operator](observed, value);
    };
    return group.match === "all" ? group.conditions.every(check) : group.conditions.some(check);
  };
  const explainMatch = (group: RuleGroup, side: ContractSide) => {
    if (!explain) return {};
    const values = valuesFor(side);
    const conditions = group.conditions.flatMap((condition) => {
      const observed = values[condition.signal];
      return observed !== undefined && compare[condition.operator](observed, condition.value)
        ? [{ ...condition, observed }] : [];
    });
    return { trigger: { time, match: group.match, conditions } };
  };
  const entrySide = () => {
    if (strategy.side !== "higher") return meets(strategy.entry, strategy.side) ? strategy.side : null;
    const matches = (["yes", "no"] as const).filter((side) => meets(strategy.entry, side));
    return matches.sort((left, right) => (valuesFor(right).midpoint ?? 0) - (valuesFor(left).midpoint ?? 0))[0] ?? null;
  };
  if (state.position) {
    if (strategy.exit && meets(strategy.exit, state.position.side)) {
      state.pending = { kind: "exit", ...explainMatch(strategy.exit, state.position.side) };
    }
  } else if (state.reenterAfter === null || time >= state.reenterAfter) {
    const side = entrySide();
    if (side) state.pending = { kind: "entry", side, ...explainMatch(strategy.entry, side) };
  }
  return trade;
}

export function settlePaperTrading(state: PaperTradeState, outcome: ContractSide, time: number): Trade | null {
  state.pending = null;
  if (!state.position) return null;
  const { side, cost, contracts } = state.position;
  const price = outcome === side ? dollarUnits : 0;
  const proceeds = price * contracts;
  const pnl = proceeds - cost;
  state.cash += proceeds;
  state.realizedPnl += pnl;
  state.position = null;
  return { type: "settlement", time, side, contracts, price, fee: 0, realizedPnl: pnl };
}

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
  const state = startPaperTrading(startingCash);
  let peak = startingCash;
  let drawdown = 0;
  let trailingVolume = 0;
  let baselineIndex = -1;
  const trades: Trade[] = [];
  const equity: EquityPoint[] = [{ time: from, equity: startingCash }];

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

    const baseline = baselineIndex < 0 ? undefined : quotes[baselineIndex];
    const trade = advancePaperTrading(state, strategy, quote, market.closeTime, fee, baseline, baseline ? trailingVolume : undefined);
    if (trade) trades.push(trade);
    recordEquity(time, paperEquity(state));
  }

  if (market.settlement && market.settlement.time <= to) {
    const trade = settlePaperTrading(state, market.settlement.outcome, market.settlement.time);
    if (trade) {
      trades.push(trade);
      recordEquity(trade.time, paperEquity(state));
    }
  }
  const endingEquity = paperEquity(state);
  if (equity[equity.length - 1].time < to) recordEquity(to, endingEquity);
  return {
    netPnl: endingEquity - startingCash,
    realizedPnl: state.realizedPnl,
    drawdown,
    endingEquity,
    equity,
    trades,
    fillCount: trades.filter((trade) => trade.type !== "settlement").length,
    openPosition: state.position ? {
      contracts: state.position.contracts, mark: state.mark, unrealizedPnl: endingEquity - state.cash - state.position.cost,
    } : null,
  };
}
