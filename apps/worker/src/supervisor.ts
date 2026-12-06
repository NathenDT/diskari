import {
  advancePaperTrading, agentForecast, agentIntervalMs, centUnits, defaultReplay, dollarUnits, KalshiHttpError,
  kalshiTarget, minuteMs, paperEquity, priceUnits, settlePaperTrading, sideQuote, startPaperTrading, strategySpec,
  type AgentAsker, type AgentForecast, type ContractSide, type PaperTradeState, type Quote, type StrategySpec, type Trade,
} from "@diskari/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LiveMarket, QuoteSource } from "./quotes";

const startingCash = priceUnits(defaultReplay.cash);
const fee = priceUnits(defaultReplay.fee);

type PriceSample = Quote & { totalVolume: number | null };

type AgentCheck = { at: number; forecast: AgentForecast | null };

type RunState = {
  trade: PaperTradeState;
  quotes: PriceSample[];
  marketPercent: number | null;
  settledClose: number | null;
  agentCheck: AgentCheck | null;
};

export type PaperRunClaim = {
  run_id: string;
  strategy: unknown;
  target: unknown;
  sequence: number;
  market_ticker: string | null;
  state: RunState | null;
  agent_allowed?: boolean;
};

type PaperActivity = {
  time: string;
  marketSide: ContractSide;
  marketPercent: number;
  movePoints: number | null;
  returnPercent: number;
  trade: Trade | null;
};

type Step = {
  status: "waiting" | "running" | "paused" | "settling" | "complete";
  ticker: string | null;
  state: RunState;
  activity: PaperActivity | null;
  retryAfter?: number;
};

function record(state: RunState, time: number, marketSide: ContractSide, marketPercent: number, trade: Trade | null): PaperActivity {
  const movePoints = state.marketPercent === null ? null : marketPercent - state.marketPercent;
  state.marketPercent = marketPercent;
  return {
    time: new Date(time).toISOString(),
    marketSide,
    marketPercent,
    movePoints,
    returnPercent: (paperEquity(state.trade) - startingCash) / startingCash * 100,
    trade,
  };
}

function addQuote(
  state: RunState,
  market: LiveMarket,
  quote: NonNullable<LiveMarket["quote"]>,
  time: number,
  strategy: StrategySpec,
  forecast: AgentForecast | null | undefined,
) {
  const sample = { ...quote, time, volume: 0, totalVolume: market.volume };
  state.quotes.push(sample);
  const oldest = time - 5 * minuteMs;
  while (state.quotes.length > 1 && state.quotes[1].time <= oldest) state.quotes.shift();
  const baseline = state.quotes[0].time <= oldest ? state.quotes[0] : undefined;
  const baseVolume = baseline?.totalVolume;
  const trailingVolume = baseVolume != null && market.volume != null && market.volume >= baseVolume
    ? market.volume - baseVolume : undefined;
  return advancePaperTrading(
    state.trade, strategy, sample, market.closeTime, fee, baseline, trailingVolume, false,
    strategy.agent ? forecast : undefined,
  );
}

const missingAgentKey = new Set<string>();
const blockedAgent = new Set<string>();

function readAgentCheck(value: RunState["agentCheck"] | undefined): AgentCheck | null {
  if (!value || typeof value.at !== "number" || !Number.isFinite(value.at)) return null;
  if (value.forecast === null) return { at: value.at, forecast: null };
  const parsed = agentForecast.safeParse(value.forecast);
  return parsed.success ? { at: value.at, forecast: parsed.data } : null;
}

function cents(units: number) {
  return Math.round(units / centUnits * 10) / 10;
}

async function agentRead(
  state: RunState,
  strategy: StrategySpec,
  market: LiveMarket,
  targetTitle: string,
  now: number,
  askAgent: AgentAsker | null,
  runId: string,
  forecastForQuote: NonNullable<LiveMarket["quote"]>,
): Promise<AgentForecast | null> {
  const cached = readAgentCheck(state.agentCheck);
  if (cached && now - cached.at < agentIntervalMs) return cached.forecast;
  let forecast = cached?.forecast ?? null;
  if (!askAgent) {
    if (!missingAgentKey.has(runId)) {
      missingAgentKey.add(runId);
      console.error(`Paper run ${runId} has an agent, but OPENAI_API_KEY is not set on the worker. The bot will hold.`);
    }
  } else if (strategy.agent) {
    try {
      forecast = await askAgent({
        ticker: market.ticker,
        title: market.title || targetTitle,
        rules: market.rules,
        brief: strategy.agent.brief,
        side: strategy.side,
        yesBidCents: cents(forecastForQuote.yesBid),
        yesAskCents: cents(forecastForQuote.yesAsk),
        minutesToClose: Math.max(0, Math.round((market.closeTime - now) / minuteMs * 10) / 10),
        position: state.trade.position?.side ?? "flat",
      }) ?? forecast;
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      console.error(`Paper run ${runId} agent read failed: ${message}`);
    }
  }
  state.agentCheck = { at: now, forecast };
  return forecast;
}

export async function stepRun(
  claim: PaperRunClaim,
  source: QuoteSource,
  clock: () => number = Date.now,
  askAgent: AgentAsker | null = null,
): Promise<Step> {
  const strategy = strategySpec.parse(claim.strategy);
  const target = kalshiTarget.parse(claim.target);
  const state = claim.state ?? { trade: startPaperTrading(startingCash), quotes: [], marketPercent: null, settledClose: null, agentCheck: null };
  state.agentCheck = readAgentCheck(state.agentCheck);
  const marketSide = strategy.side === "higher" ? "yes" : strategy.side;
  const ticker = claim.market_ticker;
  const nextContract = target.kind === "series" && (!ticker || state.settledClose !== null);
  const unavailable = (status: "waiting" | "paused" | "settling", retryAfter?: number): Step => {
    state.trade.pending = null;
    state.quotes = [];
    return { status, ticker, state, activity: null, retryAfter };
  };

  let market: LiveMarket | null;
  try {
    market = nextContract
      ? (await source.series(target.ticker, clock())).find((entry) => entry.closeTime > (state.settledClose ?? 0)) ?? null
      : await source.market(ticker ?? target.ticker);
  } catch (error) {
    if (error instanceof KalshiHttpError && error.status === 429) return unavailable("paused", error.retryAfterMs);
    return unavailable("paused");
  }
  if (!market) return unavailable(nextContract ? "waiting" : "paused");
  const now = clock();

  if (ticker !== market.ticker) {
    state.quotes = [];
    state.marketPercent = null;
    state.settledClose = null;
    state.agentCheck = null;
  }
  if (market.settlement) {
    const trade = settlePaperTrading(state.trade, market.settlement.outcome, market.settlement.time);
    const price = market.settlement.outcome === marketSide ? dollarUnits : 0;
    const activity = record(state, now, marketSide, price / centUnits, trade);
    state.settledClose = market.closeTime;
    state.quotes = [];
    return { status: target.kind === "series" ? "waiting" : "complete", ticker: market.ticker, state, activity };
  }

  if (now >= market.closeTime) return { ...unavailable("settling"), ticker: market.ticker };
  if (now < market.openTime) return { ...unavailable("waiting"), ticker: market.ticker };
  if (!market.active || !market.quote) return { ...unavailable("paused"), ticker: market.ticker };
  if (strategy.agent && claim.agent_allowed !== true && !blockedAgent.has(claim.run_id)) {
    blockedAgent.add(claim.run_id);
    console.error(`Paper run ${claim.run_id} has an agent, but this account does not include it. Price rules will run.`);
  }
  const forecast = strategy.agent && claim.agent_allowed === true
    ? await agentRead(state, strategy, market, target.title, now, askAgent, claim.run_id, market.quote)
    : undefined;
  const trade = addQuote(state, market, market.quote, now, strategy, forecast);
  const { bid, ask } = sideQuote({ ...market.quote, time: now, volume: 0 }, marketSide);
  return {
    status: "running", ticker: market.ticker, state,
    activity: record(state, now, marketSide, (bid + ask) / 2 / centUnits, trade),
  };
}

function cacheQuotes(source: QuoteSource): QuoteSource {
  const markets = new Map<string, ReturnType<QuoteSource["market"]>>();
  const series = new Map<string, ReturnType<QuoteSource["series"]>>();
  return {
    market(ticker) {
      if (!markets.has(ticker)) markets.set(ticker, source.market(ticker));
      return markets.get(ticker)!;
    },
    series(ticker, now) {
      if (!series.has(ticker)) series.set(ticker, source.series(ticker, now));
      return series.get(ticker)!;
    },
  };
}

export async function runPaperBatch(supabase: SupabaseClient, source: QuoteSource, config: {
  workerId: string;
  leaseSeconds: number;
  paperTickMs: number;
}, askAgent: AgentAsker | null = null) {
  const { data, error } = await supabase.rpc("claim_paper_runs", {
    p_worker_id: config.workerId, p_lease_seconds: config.leaseSeconds, p_limit: 12,
  });
  if (error) throw error;
  const runs = (data ?? []) as PaperRunClaim[];
  const quotes = cacheQuotes(source);
  for (let offset = 0; offset < runs.length; offset += 4) {
    await Promise.all(runs.slice(offset, offset + 4).map(async (claim) => {
      try {
        const step = await stepRun(claim, quotes, Date.now, askAgent);
        const { error: commitError } = await supabase.rpc("record_paper_step", {
          p_worker_id: config.workerId, p_run_id: claim.run_id, p_sequence: claim.sequence,
          p_delay_ms: Math.max(config.paperTickMs, step.retryAfter ?? 0), p_status: step.status,
          p_market_ticker: step.ticker, p_state: step.state, p_activity: step.activity,
        });
        if (commitError) throw commitError;
      } catch (error) {
        const message = error && typeof error === "object" && "message" in error ? error.message : "Unknown error";
        console.error(`Paper run ${claim.run_id}: ${message}`);
      }
    }));
  }
  return runs.length;
}

export async function release(supabase: SupabaseClient, workerId: string) {
  const { error } = await supabase.rpc("release_worker_leases", { p_worker_id: workerId });
  if (error) throw error;
}
