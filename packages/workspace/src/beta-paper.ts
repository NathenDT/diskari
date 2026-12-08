import {
  betaMarketView, betaRoundMs, conditionLabel, formatMoney, signalInfo, type ContractSide, type StrategySpec, type Trade,
} from "@diskari/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";

export type BetaRun = {
  id: string;
  round: number;
  bot_id: string;
  revision_number: number;
  strategy: StrategySpec;
  cash: number;
  outcome: ContractSide | null;
};
export type BetaFill = { tick: number; trade: Trade; cash_after: number };

const runColumns = "id,round,bot_id,revision_number,strategy,cash,outcome";
const pageSize = 20;

export function betaRoundLabel(round: number) {
  return new Date(round * betaRoundMs).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

export function betaTime(time: number) {
  return new Date(time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

export function betaCountdown(view: ReturnType<typeof betaMarketView>) {
  const seconds = Math.ceil(view.remainingMs / 1000);
  const remaining = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const event = view.phase === "open" ? "Closes" : view.phase === "settling" ? "Settles" : "Next round";
  return `${event} in ${remaining}`;
}

export function betaFillCopy({ trade, cash_after }: BetaFill) {
  const action = trade.type === "entry" ? "Bought" : trade.type === "exit" ? "Sold" : "Settled";
  return {
    title: `${action} ${trade.contracts} ${trade.side.toUpperCase()} at ${formatMoney(trade.price)} per contract`,
    balance: `Fee ${formatMoney(trade.fee)} · Cash after ${formatMoney(cash_after)}`,
    time: `${trade.type === "settlement" ? "Settled" : "Filled"} at ${betaTime(trade.time)}`,
    rule: trade.trigger?.rationale
      ? trade.trigger.rationale
      : trade.trigger
        ? `${trade.type === "entry" ? "Entry" : "Exit"} rule matched (${trade.trigger.match}) at ${betaTime(trade.trigger.time)}`
        : trade.type === "settlement" ? "The market settled and paid out the open position." : null,
    conditions: trade.trigger?.conditions.map((condition) => {
      const { unit } = signalInfo[condition.signal];
      const observed = Number(condition.observed.toFixed(4));
      return `${conditionLabel(condition)} · observed ${observed}${unit === "¢" ? unit : ` ${unit}`}`;
    }) ?? [],
  };
}

function usePoll(active: boolean, load: (live: () => boolean) => Promise<void>, refresh: number) {
  const callback = useRef(load);
  callback.current = load;
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      await callback.current(() => live);
      if (live) timer = setTimeout(() => void poll(), 5000);
    }
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [active, refresh]);
}

export function useBetaPaper(client: SupabaseClient | null) {
  const [clock, setClock] = useState<{ server: number; local: number }>();
  const [elapsed, setElapsed] = useState(0);
  const [recent, setRecent] = useState<BetaRun[]>([]);
  const [older, setOlder] = useState<BetaRun[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const refreshNow = useCallback(() => setRefresh((value) => value + 1), []);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [paging, setPaging] = useState(false);
  const startLock = useRef(false);
  const historyLock = useRef(false);

  usePoll(Boolean(client), async (live) => {
    if (!client) return;
    try {
      const [clockResult, runsResult] = await Promise.all([
        client.rpc("beta_paper_clock"),
        client.from("beta_paper_runs").select(runColumns).order("round", { ascending: false }).limit(pageSize + 1),
      ]);
      if (!live()) return;
      if (clockResult.error || !Number.isSafeInteger(clockResult.data) || runsResult.error) throw new Error("Couldn’t load paper trading.");
      setClock({ server: clockResult.data, local: performance.now() });
      setElapsed(0);
      setRecent((runsResult.data ?? []) as BetaRun[]);
      setError("");
    } catch {
      if (live()) setError("Couldn’t sync paper trading. Retrying…");
    }
  }, refresh);

  useEffect(() => {
    if (!clock) return;
    const timer = setInterval(() => setElapsed(performance.now() - clock.local), 1000);
    return () => clearInterval(timer);
  }, [clock]);

  // Refresh against Supabase before displaying a new round.
  const serverMs = clock && Math.min(clock.server + elapsed, (Math.floor(clock.server / betaRoundMs) + 1) * betaRoundMs - 1);
  const view = serverMs === undefined ? undefined : betaMarketView(serverMs);
  const byRound = new Map([...older, ...recent.slice(0, pageSize)].map((run) => [run.round, run]));
  const runs = [...byRound.values()].sort((a, b) => b.round - a.round);
  const current = runs.find((run) => run.round === view?.round);
  const more = older.length ? hasMore : recent.length > pageSize;

  async function loadOlder() {
    const oldest = runs.at(-1);
    if (!client || !oldest || historyLock.current) return;
    historyLock.current = true;
    setPaging(true);
    try {
      const { data, error: cause } = await client.from("beta_paper_runs").select(runColumns)
        .lt("round", oldest.round).order("round", { ascending: false }).limit(pageSize + 1);
      if (cause) throw cause;
      const rows = (data ?? []) as BetaRun[];
      setOlder(runs.concat(rows.slice(0, pageSize)));
      setHasMore(rows.length > pageSize);
    } finally {
      historyLock.current = false;
      setPaging(false);
    }
  }

  async function start(round: number, botId: string, revision: number) {
    if (!client || startLock.current) return false;
    startLock.current = true;
    setStarting(true);
    try {
      const { error: cause } = await client.rpc("start_beta_paper_run", {
        p_round: round, p_bot_id: botId, p_revision_number: revision,
      });
      if (cause) throw new Error(cause.message || "Couldn’t start paper trading.");
      return true;
    } finally {
      startLock.current = false;
      setStarting(false);
      refreshNow();
    }
  }

  return { view, runs, current, error, more, loadOlder, paging, start, starting, refreshNow };
}

export function useBetaFills(client: SupabaseClient | null, runId: string, settled: boolean) {
  const [fills, setFills] = useState<BetaFill[] | null>(null);
  const [error, setError] = useState("");
  usePoll(Boolean(client && runId), async (live) => {
    if (!client) return;
    try {
      const { data, error: cause } = await client.from("beta_paper_fills").select("tick,trade,cash_after")
        .eq("run_id", runId).order("tick", { ascending: false });
      if (cause) throw cause;
      if (live()) {
        setFills((data ?? []) as BetaFill[]);
        setError("");
      }
    } catch {
      if (live()) setError("Couldn’t load fills. Retrying…");
    }
  }, Number(settled));
  return { fills, error };
}

export function useBetaEnrollment(paper: ReturnType<typeof useBetaPaper>, model: import("./index").WorkspaceModel, onStart: () => void) {
  const [pending, setPending] = useState<{ round: number; revision: number }>();
  const [error, setError] = useState("");
  const revision = model.latest?.number;
  const botId = model.subject?.id;
  const round = paper.view?.round;
  const ready = Boolean(revision && botId && model.syncStatus === "saved" && !model.dirty
    && !paper.error && !paper.current && paper.view?.canJoin && !paper.starting);

  function begin() {
    if (!ready || round === undefined || !revision) return;
    setError("");
    setPending({ round, revision });
  }

  async function confirm() {
    if (!pending || !botId || paper.starting) return;
    if (!ready || pending.round !== round || pending.revision !== revision) {
      setPending(undefined);
      setError("The round or saved revision changed. Review it again before running.");
      return;
    }
    try {
      if (await paper.start(pending.round, botId, pending.revision)) {
        setPending(undefined);
        onStart();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t start paper trading.");
    }
  }

  return { pending, error, ready, begin, confirm, cancel: () => { setPending(undefined); setError(""); } };
}
