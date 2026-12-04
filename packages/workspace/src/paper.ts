import { kalshiTarget, type KalshiTarget, type Trade } from "@diskari/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import type { WorkspaceModel } from "./index";

type PaperRun = {
  id: string;
  revision_number: number;
  target: KalshiTarget;
  status: "waiting" | "running" | "paused" | "settling" | "complete" | "stopped";
  market_ticker: string | null;
  sequence: number;
  started_at: string;
};

type PaperActivity = {
  sequence: number;
  observed_at: string;
  market_ticker: string;
  market_side: "yes" | "no";
  market_percent: number;
  move_points: number | null;
  return_percent: number;
  trade: Trade | null;
};

const runColumns = "id,revision_number,target,status,market_ticker,sequence,started_at";
const activityColumns = "sequence,observed_at,market_ticker,market_side,market_percent,move_points,return_percent,trade";
const pageSize = 20;
const runPageSize = 30;
const refreshMs = 5000;

export const paperStatusLabel: Record<PaperRun["status"], string> = {
  waiting: "Waiting for a market",
  running: "Paper trading",
  paused: "Waiting for a quote",
  settling: "Waiting for settlement",
  complete: "Complete",
  stopped: "Stopped",
};

export function paperPercent(value: number) {
  return `${Number(value).toFixed(2)}%`;
}

export function paperSignedPercent(value: number, unit = "%") {
  const rounded = Number(Number(value).toFixed(2));
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(2)}${unit}`;
}

function returnPercent(value: number) {
  return `${value.toFixed(5).replace(/(\.\d{2}\d*?)0+$/, "$1")}%`;
}

export function paperReturnPercent(value: number) {
  const rounded = Number(Number(value).toFixed(5));
  return `${rounded > 0 ? "+" : ""}${returnPercent(rounded)}`;
}

export function paperReturnChart(activity: Pick<PaperActivity, "observed_at" | "return_percent" | "sequence">[]) {
  const samples = activity.map((entry) => ({ time: Date.parse(entry.observed_at), value: Number(entry.return_percent), sequence: entry.sequence }))
    .filter(({ time, value }) => Number.isFinite(time) && Number.isFinite(value))
    .sort((left, right) => left.time - right.time || left.sequence - right.sequence);
  const last = samples.at(-1);
  if (!last) return null;

  const start = samples[0].time;
  const elapsed = last.time - start;
  const peak = samples.reduce((maximum, sample) => Math.max(maximum, Math.abs(sample.value)), 0);
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(peak, 0.00001)));
  const edge = peak ? Math.ceil(peak * 1.15 / magnitude) * magnitude : 0.01;
  const firstDate = new Date(start);
  const lastDate = new Date(last.time);
  const acrossDates = firstDate.toDateString() !== lastDate.toDateString();
  const timeFormat = new Intl.DateTimeFormat(undefined, {
    ...(acrossDates ? { month: "short", day: "numeric" } : {}),
    hour: "numeric", minute: "2-digit", ...(elapsed < 5 * 60_000 ? { second: "2-digit" } : {}),
  });
  return {
    points: samples.map(({ time, value }) => [elapsed ? (time - start) / elapsed * 100 : 50, 50 - value / edge * 50] as const),
    ticks: [edge, 0, -edge].map(returnPercent),
    times: (elapsed ? [firstDate, lastDate] : [firstDate]).map((date) => timeFormat.format(date)),
    latest: paperReturnPercent(last.value),
  };
}

export type PaperReturnChartData = NonNullable<ReturnType<typeof paperReturnChart>>;

export function paperActivityLabel(activity: PaperActivity) {
  if (!activity.trade) return "Quote";
  const { type, side, contracts } = activity.trade;
  const action = type === "entry" ? "Bought" : type === "exit" ? "Sold" : "Settled";
  return `${action} ${contracts} ${side.toUpperCase()}`;
}

type ActivityWindow = { runId?: string; entries: PaperActivity[]; expanded: boolean; more: boolean };
const emptyWindow: ActivityWindow = { entries: [], expanded: false, more: false };

function mergeActivity(first: PaperActivity[], second: PaperActivity[]) {
  const entries = new Map(first.map((entry) => [entry.sequence, entry]));
  for (const entry of second) entries.set(entry.sequence, entry);
  return [...entries.values()].sort((left, right) => right.sequence - left.sequence);
}

function readActivity(client: SupabaseClient, botId: string, runId: string, before?: number) {
  const query = client.from("paper_activity").select(activityColumns).eq("bot_id", botId).eq("run_id", runId);
  return (before === undefined ? query : query.lt("sequence", before)).order("sequence", { ascending: false }).limit(pageSize);
}

function errorMessage(error: unknown, fallback: string) {
  return error && typeof error === "object" && "message" in error ? String(error.message) : fallback;
}

export function usePaperDeployment(client: SupabaseClient | null, model: WorkspaceModel, targetLookup: {
  url: string;
  useBearer?: true;
}, onDeploymentChange: () => void) {
  const latest = model.latest;
  const botId = latest ? model.subject?.id ?? "" : "";
  const savedTarget = latest?.kalshiTarget ?? (model.subject?.kalshiTarget ? undefined : model.target);
  const [recentRuns, setRecentRuns] = useState<PaperRun[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activityWindow, setActivityWindow] = useState(emptyWindow);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [olderRuns, setOlderRuns] = useState<PaperRun[]>([]);
  const [ranOutOfRuns, setRanOutOfRuns] = useState(false);
  const [pagingRuns, setPagingRuns] = useState(false);
  const [paging, setPaging] = useState(false);
  const [runLoadingError, setRunLoadingError] = useState("");
  const [activityError, setActivityError] = useState("");
  const [actionError, setActionError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const mounted = useRef(false);
  const selectedRunRef = useRef<string | undefined>(undefined);

  const currentRun = recentRuns[0];
  const recentIds = new Set(recentRuns.map(({ id }) => id));
  const runs = [...recentRuns, ...olderRuns.filter(({ id }) => !recentIds.has(id))];
  const selectedRun = runs.find((run) => run.id === historyId) ?? currentRun;
  const runId = selectedRun?.id;
  selectedRunRef.current = runId;
  const activeRun = currentRun && currentRun.status !== "stopped" && currentRun.status !== "complete" ? currentRun : null;
  const canDeploy = Boolean(client && latest && model.syncStatus === "saved" && savedTarget && !busy);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!client || !botId) return;
    const database = client;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const { data, error } = await database.from("paper_runs").select(runColumns)
          .eq("bot_id", botId).order("started_at", { ascending: false }).order("id", { ascending: false }).limit(runPageSize);
        if (error) throw error;
        if (active) {
          setRecentRuns((data ?? []) as PaperRun[]);
          setRunLoadingError("");
          setLoaded(true);
        }
      } catch {
        if (active) setRunLoadingError("Couldn’t load paper deployments.");
      } finally {
        if (active) timer = setTimeout(() => void load(), refreshMs);
      }
    }
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [client, botId, refresh]);

  useEffect(() => {
    setActivityWindow(emptyWindow);
    setPaging(false);
    setActivityError("");
    if (!client || !runId) return;
    const database = client;
    const id = runId;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const { data, error } = await readActivity(database, botId, id);
        if (error) throw error;
        if (active) {
          const entries = (data ?? []) as PaperActivity[];
          setActivityWindow((previous) => {
            const stillConnected = entries.some((entry) => entry.sequence === previous.entries[0]?.sequence);
            if (previous.runId === id && previous.expanded && stillConnected) return { ...previous, entries: mergeActivity(previous.entries, entries) };
            return { runId: id, entries, expanded: false, more: entries.length === pageSize };
          });
          setActivityError("");
        }
      } catch {
        if (active) setActivityError("Couldn’t load paper activity.");
      } finally {
        if (active) timer = setTimeout(() => void load(), refreshMs);
      }
    }
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [client, botId, runId]);

  const currentActivity = activityWindow.runId === runId ? activityWindow : emptyWindow;
  const activity = currentActivity.entries;
  async function loadOlder() {
    const oldest = activity.at(-1)?.sequence;
    if (!client || !runId || oldest === undefined || paging) return;
    setPaging(true);
    try {
      const { data, error } = await readActivity(client, botId, runId, oldest);
      if (error) throw error;
      if (selectedRunRef.current !== runId) return;
      setActivityWindow((previous) => {
        if (previous.runId !== runId || !previous.entries.some((entry) => entry.sequence === oldest)) return previous;
        const entries = mergeActivity(previous.entries, (data ?? []) as PaperActivity[]);
        return { runId, entries, expanded: true, more: (data?.length ?? 0) === pageSize };
      });
      setActivityError("");
    } catch {
      if (selectedRunRef.current === runId) setActivityError("Couldn’t load older paper activity.");
    } finally {
      if (selectedRunRef.current === runId) setPaging(false);
    }
  }

  async function loadOlderRuns() {
    const oldest = runs.at(-1);
    if (!client || !oldest || pagingRuns) return;
    setPagingRuns(true);
    try {
      const { data, error } = await client.from("paper_runs").select(runColumns).eq("bot_id", botId)
        .or(`started_at.lt.${oldest.started_at},and(started_at.eq.${oldest.started_at},id.lt.${oldest.id})`)
        .order("started_at", { ascending: false }).order("id", { ascending: false }).limit(runPageSize);
      if (error) throw error;
      if (!mounted.current) return;
      setOlderRuns([...runs, ...((data ?? []) as PaperRun[])]);
      setRanOutOfRuns((data?.length ?? 0) < runPageSize);
      setActivityError("");
    } catch {
      if (mounted.current) setActivityError("Couldn’t load earlier paper runs.");
    } finally {
      if (mounted.current) setPagingRuns(false);
    }
  }

  function begin() {
    setActionError("");
    setConfirming(true);
  }

  function dismiss() {
    setConfirming(false);
    setActionError("");
    if (model.subject?.paperPromptPending) model.dismissPaperPrompt();
  }

  async function chooseMarket(ticker: string) {
    if (!client || !ticker.trim() || !latest || busy) return;
    setBusy(true);
    setActionError("");
    try {
      if (!targetLookup.url) throw new Error("Configure Diskari’s API URL to look up a market.");
      const headers: Record<string, string> = {};
      if (targetLookup.useBearer) {
        const { data, error } = await client.auth.getSession();
        if (error || !data.session?.access_token) throw new Error("Sign in again to look up a market.");
        headers.Authorization = `Bearer ${data.session.access_token}`;
      }
      const response = await fetch(`${targetLookup.url}?target=${encodeURIComponent(ticker.trim())}`, { headers });
      const body = await response.json() as { target?: unknown; error?: string };
      if (!response.ok) throw new Error(body.error ?? "Couldn’t look up that Kalshi market.");
      const target = kalshiTarget.safeParse(body.target);
      if (!target.success) throw new Error("Diskari could not read the Kalshi target.");
      if (mounted.current) model.savePaperTarget(target.data);
    } catch (error) {
      if (mounted.current) setActionError(errorMessage(error, "Couldn’t look up that Kalshi market."));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function change(operation: "deploy" | "stop") {
    if (!client || busy) return;
    setBusy(true);
    setActionError("");
    try {
      if (operation === "deploy" && canDeploy && latest) {
        const { error } = await client.rpc("deploy_paper_bot", { p_bot_id: botId, p_revision_number: latest.number });
        if (error) throw error;
        onDeploymentChange();
        if (!mounted.current) return;
        setHistoryId(null);
        dismiss();
      } else if (operation === "stop" && activeRun) {
        const { error } = await client.rpc("stop_paper_bot", { p_bot_id: botId, p_run_id: activeRun.id });
        if (error) throw error;
        onDeploymentChange();
      }
      if (mounted.current) setRefresh((current) => current + 1);
    } catch (error) {
      if (mounted.current) setActionError(errorMessage(error, "Couldn’t change the deployment."));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return {
    activeRun, currentRun, selectedRun, runs, loaded, savedTarget, confirming, busy, canDeploy,
    firstPrompt: Boolean(model.subject?.paperPromptPending && !currentRun && !confirming),
    activity, error: actionError || runLoadingError || activityError, more: currentActivity.more,
    paging, loadOlder, setHistoryId, begin, dismiss, chooseMarket, change,
    moreRuns: recentRuns.length === runPageSize && !ranOutOfRuns, pagingRuns, loadOlderRuns,
  };
}
