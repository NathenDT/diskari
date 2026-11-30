import {
  defaultReplay, paperTimes, priceUnits, runReplay, strategySpec,
  type Market, type StrategySpec,
} from "@diskari/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { QuoteSource } from "./quotes";

type DeploymentRecord = {
  user_id: string;
  bot_id: string;
  revision_number: number;
  strategy: unknown;
  market_id: string;
  status: string;
};

type SessionRecord = {
  user_id: string;
  bot_id: string;
  revision_number: number;
  market_id: string;
  quote_index: number;
  status: "running" | "complete";
  net_pnl: number | string;
  realized_pnl: number | string;
  drawdown: number | string;
  fills: number;
  open_position: { contracts: number; mark: number; unrealizedPnl: number } | null;
  cash: number | string;
  fee: number | string;
  updated_at?: string;
};

type Runner = {
  deployment: DeploymentRecord;
  market: Market;
  strategy: StrategySpec;
  times: number[];
  session: SessionRecord | null;
};

let runners: Runner[] = [];
let live = 0;

export function liveCount() {
  return live;
}

export function clearRunners() {
  runners = [];
  live = 0;
}

function key(userId: string, botId: string) {
  return `${userId}:${botId}`;
}

function whole(value: number | string, label: string) {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error(`${label} is invalid.`);
  return parsed;
}

export async function refresh(supabase: SupabaseClient, source: QuoteSource, workerId: string, leaseSeconds: number) {
  const { data, error } = await supabase.rpc("claim_live_deployments", {
    p_worker_id: workerId,
    p_lease_seconds: leaseSeconds,
  });
  if (error) throw error;
  const claimed = (data ?? []) as DeploymentRecord[];
  live = claimed.length;
  if (!claimed.length) {
    runners = [];
    return;
  }

  const userIds = [...new Set(claimed.map((deployment) => deployment.user_id))];
  const { data: sessionRows, error: sessionError } = await supabase
    .from("paper_sessions")
    .select("*")
    .in("user_id", userIds);
  if (sessionError) throw sessionError;
  const sessions = new Map<string, SessionRecord>();
  for (const row of (sessionRows ?? []) as SessionRecord[]) sessions.set(key(row.user_id, row.bot_id), row);

  const next: Runner[] = [];
  for (const deployment of claimed) {
    const parsed = strategySpec.safeParse(deployment.strategy);
    const market = source.load(deployment.market_id);
    if (!parsed.success || !market?.quotes.length) {
      console.error(`Skipping ${deployment.user_id}/${deployment.bot_id}: strategy or market is not runnable.`);
      continue;
    }
    const session = sessions.get(key(deployment.user_id, deployment.bot_id)) ?? null;
    const aligned = session
      && session.revision_number === deployment.revision_number
      && session.market_id === deployment.market_id
      ? session
      : null;
    next.push({ deployment, market, strategy: parsed.data, times: paperTimes(market), session: aligned });
  }
  runners = next;
}

export async function advance(supabase: SupabaseClient) {
  for (const runner of runners) {
    if (runner.session?.status === "complete") continue;
    const index = runner.session?.quote_index ?? 0;
    if (index >= runner.times.length) continue;
    try {
      const cash = runner.session ? whole(runner.session.cash, "Cash") : priceUnits(defaultReplay.cash);
      const fee = runner.session ? whole(runner.session.fee, "Fee") : priceUnits(defaultReplay.fee);
      const result = runReplay(runner.strategy, runner.market, {
        from: runner.market.quotes[0].time,
        to: runner.times[index],
        cash,
        fee,
      });
      const quoteIndex = index + 1;
      const row: SessionRecord = {
        user_id: runner.deployment.user_id,
        bot_id: runner.deployment.bot_id,
        revision_number: runner.deployment.revision_number,
        market_id: runner.deployment.market_id,
        quote_index: quoteIndex,
        status: quoteIndex >= runner.times.length ? "complete" : "running",
        net_pnl: result.netPnl,
        realized_pnl: result.realizedPnl,
        drawdown: result.drawdown,
        fills: result.fillCount,
        open_position: result.openPosition,
        cash,
        fee,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase.from("paper_sessions").upsert(row, { onConflict: "user_id,bot_id" });
      if (error) throw error;
      runner.session = row;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Paper tick failed.";
      console.error(`Paper tick failed for ${runner.deployment.user_id}/${runner.deployment.bot_id}: ${message}`);
    }
  }
}

export async function release(supabase: SupabaseClient, workerId: string) {
  const { error } = await supabase.rpc("release_worker_leases", { p_worker_id: workerId });
  if (error) throw error;
  runners = [];
  live = 0;
}
