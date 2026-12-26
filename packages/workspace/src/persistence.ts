import { useCallback, useEffect, useRef, useState } from "react";
import { btc15mSeries, btc15mStrategy, kalshiTarget, kalshiTicker, parseDraft, starterStrategy, strategySpec, toDraft, type KalshiTarget, type Market, type StrategyDraft, type StrategySpec } from "@diskari/core";

export type Revision = { number: number; strategy: StrategySpec; savedAt: number; kalshiTarget?: KalshiTarget };
export type ChatChange = { label: string; before: string; after: string };
export type ChatMessage =
  | { id: string; role: "user"; text: string }
  | { id: string; role: "assistant"; kind: "text"; text: string; tone?: "error" }
  | { id: string; role: "assistant"; kind: "question"; question: string; options: string[] }
  | { id: string; role: "assistant"; kind: "replay"; target: KalshiTarget; revision?: number }
  | { id: string; role: "assistant"; kind: "proposal"; explanation: string; changes: ChatChange[]; status: "open" | "applied" | "dismissed" | "superseded"; target?: KalshiTarget; kalshiIssue?: string; replay?: boolean; full?: boolean };
export type Bot = {
  id: string;
  draft: StrategyDraft;
  revisions: Revision[];
  source?: { exampleId: string; creator: string; name: string };
  suggestedMarketId: string;
  kalshiSeries?: string;
  kalshiTarget?: KalshiTarget;
  messages?: ChatMessage[];
  paperPromptPending?: true;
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
const initialBetaWorkspace: BotWorkspace = { version: 1, bots: [], activeId: "" };

export function botKalshiTarget(bot?: Bot): KalshiTarget | undefined {
  if (bot?.kalshiTarget) return bot.kalshiTarget;
  const legacy = kalshiTicker.safeParse(typeof bot?.kalshiSeries === "string" ? bot.kalshiSeries.trim().toUpperCase() : undefined);
  return legacy.success ? { kind: "series", ticker: legacy.data, title: legacy.data } : undefined;
}

export function withBtc15mBot(workspace: BotWorkspace): BotWorkspace {
  const index = workspace.bots.findIndex((bot) => bot.id === btc15mBot.id);
  if (index < 0) return { ...workspace, bots: [...workspace.bots, btc15mBot] };
  const current = workspace.bots[index];
  if (botKalshiTarget(current)) return workspace;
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

function boundedText(value: unknown, max: number) {
  return typeof value === "string" && value.trim() && value.length <= max ? value : "";
}

function readMessage(value: unknown): ChatMessage | null {
  if (!value || typeof value !== "object") return null;
  const message = value as Record<string, unknown>;
  if (typeof message.id !== "string" || !message.id || message.id.length > 80) return null;
  if (message.role === "user") {
    const text = boundedText(message.text, 2000);
    return text ? { id: message.id, role: "user", text } : null;
  }
  if (message.role !== "assistant") return null;
  if (message.kind === "text") {
    const text = boundedText(message.text, 2000);
    if (!text) return null;
    return message.tone === "error"
      ? { id: message.id, role: "assistant", kind: "text", text, tone: "error" }
      : { id: message.id, role: "assistant", kind: "text", text };
  }
  if (message.kind === "question") {
    const question = boundedText(message.question, 600);
    if (!question || !Array.isArray(message.options)) return null;
    const options = message.options.filter((option) => typeof option === "string" && option.trim() && option.length <= 80).slice(0, 4);
    return { id: message.id, role: "assistant", kind: "question", question, options };
  }
  const target = kalshiTarget.safeParse(message.target);
  if (message.kind === "replay") {
    const revision = typeof message.revision === "number" && Number.isSafeInteger(message.revision) && message.revision >= 0
      ? message.revision : undefined;
    return target.success ? { id: message.id, role: "assistant", kind: "replay", target: target.data,
      ...(revision === undefined ? {} : { revision }) } : null;
  }
  if (message.kind !== "proposal") return null;
  const explanation = boundedText(message.explanation, 600);
  const status = message.status;
  if (!explanation || (status !== "open" && status !== "applied" && status !== "dismissed" && status !== "superseded") || !Array.isArray(message.changes)) return null;
  const changes = message.changes.flatMap((change) => {
    if (!change || typeof change !== "object") return [];
    const item = change as { label?: unknown; before?: unknown; after?: unknown };
    if (typeof item.label !== "string" || typeof item.before !== "string" || typeof item.after !== "string") return [];
    if (!item.label || item.label.length > 80 || item.before.length > 2000 || item.after.length > 2000) return [];
    return [{ label: item.label, before: item.before, after: item.after }];
  }).slice(0, 8);
  const kalshiIssue = boundedText(message.kalshiIssue, 300);
  return {
    id: message.id, role: "assistant", kind: "proposal", explanation, changes, status,
    ...(target.success ? { target: target.data } : {}),
    ...(kalshiIssue ? { kalshiIssue } : {}),
    ...(message.full === true ? { full: true } : {}),
    ...(target.success && message.replay === true && status === "applied" ? { replay: true } : {}),
  };
}

function readMessages(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const messages = value.flatMap((item) => {
    const message = readMessage(item);
    return message ? [message] : [];
  }).slice(-80);
  return messages.length ? messages : undefined;
}

export function readBots(value: unknown): BotWorkspace | null {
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
  const readable = bots.map((bot) => {
    const { kalshiTarget: rawTarget, messages: rawMessages, ...rest } = bot;
    const target = kalshiTarget.safeParse(rawTarget);
    const messages = readMessages(rawMessages);
    return {
      ...rest,
      draft: { ...bot.draft, agent: bot.draft.agent ?? null },
      revisions: bot.revisions.map(({ kalshiTarget: rawRevisionTarget, ...revision }) => {
        const revisionTarget = kalshiTarget.safeParse(rawRevisionTarget);
        return revisionTarget.success ? { ...revision, kalshiTarget: revisionTarget.data } : revision;
      }),
      ...(target.success ? { kalshiTarget: target.data } : {}),
      ...(messages ? { messages } : {}),
    };
  });
  const activeId = readable.find((bot) => bot.id === data.activeId)?.id ?? readable[0]?.id ?? "";
  return { version: 1, bots: readable, activeId };
}

type SyncStatus = "loading" | "saved" | "saving" | "error" | "conflict";

export function useBotPersistence(store: WorkspaceStore, replayStorage: ReplayHistoryStore, accountId: string, beta = false) {
  const initial = beta ? initialBetaWorkspace : initialWorkspace;
  const [workspace, setWorkspace] = useState(initial);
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
        setWorkspace(snapshot ? (beta ? snapshot : withBtc15mBot(snapshot)) : initial);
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
  }, [store, replayStorage, runsKey, loadAttempt, beta, initial]);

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
