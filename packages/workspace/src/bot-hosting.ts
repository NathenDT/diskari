import { paperReturnSnapshot, type PaperReturnSnapshot } from "@diskari/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";

export const botHostingLabel = {
  hosted: "Hosted",
  inactive: "Not hosted",
  checking: "Checking hosting",
  unavailable: "Status unavailable",
} as const;

export const botDeploymentLabel = {
  hosted: "Deployed",
  inactive: "Not deployed",
  checking: "Checking deployment",
  unavailable: "Status unavailable",
} as const;

export type BotHostingStatus = keyof typeof botHostingLabel;
type BotSummary = { deployed: boolean; runId: string | null; returns: PaperReturnSnapshot | null };
type HostingSummary = { deployedCount: number; bots: Record<string, BotSummary> };
type HostingSnapshot = { accountId: string; summary: HostingSummary | null };

const refreshMs = 5000;

export function useBotHosting(getClient: () => SupabaseClient, accountId: string, enabled = true) {
  const [snapshot, setSnapshot] = useState<HostingSnapshot>();
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);

  useEffect(() => {
    if (!enabled || !accountId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    async function load() {
      try {
        const { data, error } = await getClient().rpc("bot_paper_summaries");
        if (error || !data) throw error ?? new Error("Missing paper summaries");
        if (active) setSnapshot({ accountId, summary: data as HostingSummary });
      } catch {
        if (active) setSnapshot({ accountId, summary: null });
      } finally {
        if (active) timer = setTimeout(() => void load(), refreshMs);
      }
    }

    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [accountId, getClient, refreshCount, enabled]);

  const current = enabled && snapshot?.accountId === accountId ? snapshot : undefined;

  function status(botId: string): BotHostingStatus {
    if (!current) return "checking";
    if (!current.summary) return "unavailable";
    return Object.hasOwn(current.summary.bots, botId) && current.summary.bots[botId].deployed ? "hosted" : "inactive";
  }

  function returns(botId: string) {
    const bots = current?.summary?.bots;
    const bot = bots && Object.hasOwn(bots, botId) ? bots[botId] : undefined;
    if (!bot?.runId || !bot.returns) return null;
    const parsed = paperReturnSnapshot.safeParse(bot.returns);
    return parsed.success ? { runId: bot.runId, snapshot: parsed.data } : null;
  }

  return { status, returns, deployedCount: current?.summary?.deployedCount, refresh };
}

export function returnsImagePath(botId: string, runId: string, snapshot: PaperReturnSnapshot) {
  return "/api/paper-returns/image?" + new URLSearchParams({
    bot: botId, run: runId, through: String(snapshot.points.at(-1)![2]),
  });
}
