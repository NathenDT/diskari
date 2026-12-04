import {
  advancePaperTrading, centUnits, defaultReplay, dollarUnits, KalshiHttpError, kalshiTarget, minuteMs,
  paperEquity, priceUnits, settlePaperTrading, sideQuote, startPaperTrading, strategySpec,
  type ContractSide, type PaperTradeState, type Quote, type StrategySpec, type Trade,
} from "@diskari/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LiveMarket, QuoteSource } from "./quotes";

const startingCash = priceUnits(defaultReplay.cash);
const fee = priceUnits(defaultReplay.fee);

type PriceSample = Quote & { totalVolume: number | null };

type RunState = {
  trade: PaperTradeState;
  quotes: PriceSample[];
  marketPercent: number | null;
  settledClose: number | null;
};

export type PaperRunClaim = {
  run_id: string;
  strategy: unknown;
  target: unknown;
  sequence: number;
  market_ticker: string | null;
  state: RunState | null;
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

function addQuote(state: RunState, market: LiveMarket, quote: NonNullable<LiveMarket["quote"]>, time: number, strategy: StrategySpec) {
  const sample = { ...quote, time, volume: 0, totalVolume: market.volume };
  state.quotes.push(sample);
  const oldest = time - 5 * minuteMs;
  while (state.quotes.length > 1 && state.quotes[1].time <= oldest) state.quotes.shift();
  const baseline = state.quotes[0].time <= oldest ? state.quotes[0] : undefined;
  const baseVolume = baseline?.totalVolume;
  const trailingVolume = baseVolume != null && market.volume != null && market.volume >= baseVolume
    ? market.volume - baseVolume : undefined;
  return advancePaperTrading(state.trade, strategy, sample, market.closeTime, fee, baseline, trailingVolume);
}

export async function stepRun(claim: PaperRunClaim, source: QuoteSource, clock: () => number = Date.now): Promise<Step> {
  const strategy = strategySpec.parse(claim.strategy);
  const target = kalshiTarget.parse(claim.target);
  const state = claim.state ?? { trade: startPaperTrading(startingCash), quotes: [], marketPercent: null, settledClose: null };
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
  const trade = addQuote(state, market, market.quote, now, strategy);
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
}) {
  const { data, error } = await supabase.rpc("claim_paper_runs", {
    p_worker_id: config.workerId, p_lease_seconds: config.leaseSeconds, p_limit: 12,
  });
  if (error) throw error;
  const runs = (data ?? []) as PaperRunClaim[];
  const quotes = cacheQuotes(source);
  for (let offset = 0; offset < runs.length; offset += 4) {
    await Promise.all(runs.slice(offset, offset + 4).map(async (claim) => {
      try {
        const step = await stepRun(claim, quotes);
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
