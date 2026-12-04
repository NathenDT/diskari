import {
  advancePaperTrading, betaFee, betaLastTick, betaMarket, betaStartingCash, betaTickMs, minuteMs,
  settlePaperTrading, startPaperTrading, strategySpec,
  type PaperTradeState, type Trade,
} from "@diskari/core";
import type { SupabaseClient } from "@supabase/supabase-js";

export type BetaClaim = {
  id: string;
  round: number;
  strategy: unknown;
  next_tick: number;
  state: PaperTradeState | null;
  as_of_ms: number;
};

type BetaFill = { tick: number; trade: Trade; cash_after: number };
const fiveMinuteTicks = 5 * minuteMs / betaTickMs;

export function advanceBetaRun(claim: BetaClaim) {
  const market = betaMarket(claim.round);
  const strategy = strategySpec.parse(claim.strategy);
  const state = claim.state ? structuredClone(claim.state) : startPaperTrading(betaStartingCash);
  const fills: BetaFill[] = [];
  let tick = claim.next_tick;
  for (; tick <= betaLastTick && market.quotes[tick].time <= claim.as_of_ms; tick++) {
    const quote = market.quotes[tick];
    const baseline = market.quotes[tick - fiveMinuteTicks];
    const volume = baseline && market.quotes.slice(tick - fiveMinuteTicks + 1, tick + 1)
      .reduce((total, sample) => total + sample.volume, 0);
    const trade = advancePaperTrading(state, strategy, quote, market.closeTime, betaFee, baseline, volume, true);
    if (trade) fills.push({ tick, trade, cash_after: state.cash });
  }

  const outcome = claim.as_of_ms >= market.settlement.time ? market.settlement.outcome : null;
  if (outcome) {
    const trade = settlePaperTrading(state, outcome, market.settlement.time);
    if (trade) fills.push({ tick, trade, cash_after: state.cash });
  }
  return { tick, state, fills, outcome };
}

export async function runBetaBatch(supabase: SupabaseClient, config: { workerId: string; leaseSeconds: number }) {
  const { data, error } = await supabase.rpc("claim_beta_paper_runs", {
    p_worker_id: config.workerId, p_lease_seconds: config.leaseSeconds, p_limit: 12,
  });
  if (error) throw error;
  const runs = (data ?? []) as BetaClaim[];
  await Promise.all(runs.map(async (claim) => {
    try {
      const { tick, state, fills, outcome } = advanceBetaRun(claim);
      const { error: commitError } = await supabase.rpc("record_beta_paper_batch", {
        p_worker_id: config.workerId, p_run_id: claim.id, p_expected_tick: claim.next_tick,
        p_next_tick: tick, p_state: state, p_fills: fills, p_outcome: outcome,
      });
      if (commitError) throw commitError;
    } catch (cause) {
      console.error("Beta paper run failed", claim.id, cause);
    }
  }));
  return runs.length;
}
