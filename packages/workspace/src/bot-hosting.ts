import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";

export const botHostingLabel = {
  hosted: "Hosted",
  inactive: "Not hosted",
  checking: "Checking hosting",
  unavailable: "Status unavailable",
} as const;

export type BotHostingStatus = keyof typeof botHostingLabel;
type HostingSnapshot = { accountId: string; botIds: Set<string> | null };

const pageSize = 500;
const refreshMs = 5000;

export function useBotHosting(getClient: () => SupabaseClient, accountId: string, enabled = true) {
  const [snapshot, setSnapshot] = useState<HostingSnapshot>();
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;

    function publish(botIds: Set<string> | null) {
      if (!active) return;
      setSnapshot((current) => {
        const previous = current?.accountId === accountId ? current.botIds : undefined;
        if (previous === botIds) return current;
        if (previous && botIds && previous.size === botIds.size && [...botIds].every((id) => previous.has(id))) return current;
        return { accountId, botIds };
      });
    }

    async function load() {
      try {
        const client = getClient();
        const botIds = new Set<string>();
        let after: string | undefined;
        while (active) {
          const page = client.from("bot_deployments").select("bot_id")
            .eq("user_id", accountId).eq("status", "live").order("bot_id").limit(pageSize);
          const { data, error } = await (after ? page.gt("bot_id", after) : page);
          if (error) throw error;
          for (const row of data ?? []) botIds.add(row.bot_id);
          if (!data || data.length < pageSize) break;
          after = data.at(-1)?.bot_id;
        }
        publish(botIds);
      } catch {
        publish(null);
      } finally {
        if (active) timer = setTimeout(() => void load(), refreshMs);
      }
    }

    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [accountId, getClient, refreshCount, enabled]);

  function status(botId: string): BotHostingStatus {
    if (snapshot?.accountId !== accountId) return "checking";
    if (!snapshot.botIds) return "unavailable";
    return snapshot.botIds.has(botId) ? "hosted" : "inactive";
  }

  return { status, refresh };
}
