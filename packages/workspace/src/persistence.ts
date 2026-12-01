import { useCallback, useEffect, useRef, useState } from "react";
import { btc15mSeries, btc15mStrategy, parseDraft, starterStrategy, strategySpec, toDraft, type Market, type StrategyDraft, type StrategySpec } from "@diskari/core";

export type Revision = { number: number; strategy: StrategySpec; savedAt: number };
export type Bot = {
  id: string;
  draft: StrategyDraft;
  revisions: Revision[];
  source?: { exampleId: string; creator: string; name: string };
  suggestedMarketId: string;
  kalshiSeries?: string;
};
export type RunSummary = {
  id: string;
  botId: string;
  strategyName: string;
  revision: number;
  market: string;
  source: Market["source"];
  from: number;
  to: number;
  cash: number;
  fee: number;
  netPnl: number;
  drawdown: number;
  fills: number;
};
export type BotWorkspace = { version: 1; bots: Bot[]; activeId: string };
export type WorkspaceStore = {
  read: () => Promise<unknown>;
  write: (workspace: BotWorkspace) => Promise<"saved" | "conflict">;
};
export type ReplayHistoryStore = {
  read: (key: string) => Promise<string | null>;
  write: (key: string, value: string) => Promise<void>;
};

export const starter: Bot = {
  id: "initial-closing-bell",
  draft: toDraft(starterStrategy),
  revisions: [{ number: 1, strategy: starterStrategy, savedAt: 0 }],
  suggestedMarketId: "rate-decision",
};
export const btc15mBot: Bot = {
  id: "btc-15m-favorite",
  draft: toDraft(btc15mStrategy),
  revisions: [{ number: 1, strategy: btc15mStrategy, savedAt: 0 }],
  suggestedMarketId: "kxbtc15m",
  kalshiSeries: btc15mSeries,
};
const initialWorkspace: BotWorkspace = { version: 1, bots: [starter, btc15mBot], activeId: starter.id };

export function withBtc15mBot(workspace: BotWorkspace): BotWorkspace {
  const index = workspace.bots.findIndex((bot) => bot.id === btc15mBot.id);
  if (index < 0) return { ...workspace, bots: [...workspace.bots, btc15mBot] };
  const current = workspace.bots[index];
  if (current.kalshiSeries) return workspace;
  const bots = workspace.bots.slice();
  bots[index] = { ...current, kalshiSeries: btc15mBot.kalshiSeries };
  return { ...workspace, bots };
}

export function localId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function botId(taken: Iterable<string> = []) {
  const reserved = new Set(taken);
  reserved.add("new");
  let id = "";
  do {
    const uuid = localId().replace(/-/g, "");
    id = uuid.slice(0, 8);
  } while (reserved.has(id));
  return id;
}

export function sameDocument(left: unknown, right: unknown) {
  // Postgres JSONB can return object keys in a different order.
  const serialize = (value: unknown) => JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]))
      : item);
  return serialize(left) === serialize(right);
}

function readBots(value: unknown): BotWorkspace | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Partial<BotWorkspace>;
  if (data.version !== 1 || !Array.isArray(data.bots)) return null;
  const bots = data.bots;
  if (!bots.every((bot) => {
    if (!bot || typeof bot.id !== "string" || !Array.isArray(bot.revisions) || !bot.draft) return false;
    try {
      // An unfinished draft can fail validation. Parsing also checks whether its fields can be read.
      parseDraft(bot.draft);
      return bot.revisions.every((revision) => Number.isInteger(revision.number) && strategySpec.safeParse(revision.strategy).success);
    } catch {
      return false;
    }
  })) return null;
  const activeId = bots.find((bot) => bot.id === data.activeId)?.id ?? bots[0]?.id ?? "";
  return { version: 1, bots, activeId };
}

type SyncStatus = "loading" | "saved" | "saving" | "error" | "conflict";

export function useBotPersistence(store: WorkspaceStore, replayStorage: ReplayHistoryStore, accountId: string) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [ready, setReady] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("loading");
  const [storageError, setStorageError] = useState("");
  const saved = useRef<BotWorkspace | null>(null);
  const pending = useRef<BotWorkspace | null>(null);
  const unacknowledged = useRef<BotWorkspace | null>(null);
  const replayWrites = useRef(Promise.resolve());
  const writing = useRef(false);
  const blocked = useRef(false);
  const runsKey = `diskari.replay-history.v1:${accountId}`;

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [remote, history] = await Promise.all([
          store.read(),
          replayWrites.current.then(() => replayStorage.read(runsKey)).then((raw) => {
            const parsed: unknown = raw ? JSON.parse(raw) : null;
            return Array.isArray(parsed) ? parsed as RunSummary[] : [];
          }).catch(() => []),
        ]);
        if (!active) return;
        const snapshot = readBots(remote);
        if (remote !== null && !snapshot) throw new Error("The account workspace could not be read.");
        saved.current = snapshot;
        pending.current = null;
        unacknowledged.current = null;
        blocked.current = false;
        setWorkspace(snapshot ? withBtc15mBot(snapshot) : initialWorkspace);
        setRuns(history);
        setReady(true);
        setSyncStatus(snapshot ? "saved" : "saving");
      } catch {
        if (!active) return;
        setSyncStatus("error");
        setStorageError("Diskari couldn’t load your bots from Supabase.");
      }
    }
    void load();
    return () => { active = false; };
  }, [store, replayStorage, runsKey, loadAttempt]);

  const flush = useCallback(async () => {
    if (writing.current || blocked.current || !pending.current) return;
    writing.current = true;
    setSyncStatus("saving");
    try {
      for (let snapshot: BotWorkspace | null = unacknowledged.current ?? pending.current; snapshot; snapshot = pending.current) {
        // Retry the exact in-flight save before sending newer edits so a lost response can be recovered.
        unacknowledged.current = snapshot;
        const result = await store.write(snapshot);
        if (result === "conflict") {
          blocked.current = true;
          setSyncStatus("conflict");
          setStorageError("Your workspace changed in another session. Reload to get the latest cloud copy.");
          return;
        }
        unacknowledged.current = null;
        saved.current = snapshot;
        if (pending.current === snapshot) pending.current = null;
      }
      setSyncStatus("saved");
    } catch {
      blocked.current = true;
      setSyncStatus("error");
      setStorageError("Diskari couldn’t sync your latest changes to Supabase.");
    } finally {
      writing.current = false;
    }
  }, [store]);

  useEffect(() => {
    if (!ready || workspace === saved.current) return;
    pending.current = workspace;
    void flush();
  }, [ready, workspace, flush]);

  useEffect(() => {
    if (ready) {
      replayWrites.current = replayWrites.current
        .then(() => replayStorage.write(runsKey, JSON.stringify(runs)))
        .catch(() => {});
    }
  }, [ready, replayStorage, runsKey, runs]);

  function reloadWorkspace() {
    setStorageError("");
    setSyncStatus("loading");
    setReady(false);
    setLoadAttempt((attempt) => attempt + 1);
  }

  function retrySync() {
    if (!ready) {
      reloadWorkspace();
      return;
    }
    setStorageError("");
    blocked.current = false;
    void flush();
  }

  return { workspace, setWorkspace, runs, setRuns, ready, syncStatus, storageError, retrySync, reloadWorkspace };
}
