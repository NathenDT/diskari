import { kalshiReplaySummary, type KalshiReplaySummary, type KalshiTarget, type StrategySpec } from "@diskari/core";
import { useEffect, useRef, useState } from "react";
import type { ReplayHistoryStore } from "./persistence";

export type ReplayInput = { target: KalshiTarget; strategy: StrategySpec };
type SavedReplay = { key: string; summary: KalshiReplaySummary };
export type ChatReplayState = { status: "loading" } | { status: "error"; message: string; input: ReplayInput }
  | { status: "finished"; summary: KalshiReplaySummary; input?: ReplayInput };
type ReplaySession = {
  key: string;
  active: Map<string, AbortController>;
  saved: Promise<SavedReplay[]>;
};

export async function requestKalshiReplay(url: string, input: object, signal: AbortSignal, accessToken?: () => Promise<string>): Promise<unknown> {
  if (!url) throw new Error("Set EXPO_PUBLIC_API_URL to connect to the Diskari API.");
  const token = await accessToken?.();
  signal.throwIfAborted();
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(token ? { credentials: "omit" as const } : {}),
    body: JSON.stringify(input),
    signal,
  });
  const value = await response.json().catch(() => null);
  signal.throwIfAborted();
  if (!response.ok) throw new Error(typeof value?.error === "string" ? value.error : "Kalshi replay failed.");
  return value;
}

async function readReplays(storage: ReplayHistoryStore, key: string) {
  try {
    const value: unknown = JSON.parse(await storage.read(key) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.flatMap((item) => {
      if (typeof item?.key !== "string") return [];
      const parsed = kalshiReplaySummary.safeParse(item.summary);
      return parsed.success ? [{ key: item.key, summary: parsed.data }] : [];
    });
  } catch {
    return [];
  }
}

export function useChatReplays(accountId: string, storage: ReplayHistoryStore, url: string, accessToken?: () => Promise<string>) {
  const storageKey = `diskari.chat-replays.v1:${accountId}`;
  const session = useRef<ReplaySession | null>(null);
  const [saved, setSaved] = useState<{ key: string; items: SavedReplay[] }>();
  const [entries, setEntries] = useState<{ key: string; states: Record<string, ChatReplayState> }>();

  useEffect(() => {
    const current = { key: storageKey, active: new Map<string, AbortController>(), saved: readReplays(storage, storageKey) };
    session.current = current;
    setEntries({ key: storageKey, states: {} });
    setSaved(undefined);
    void current.saved.then((items) => {
      if (session.current === current) setSaved({ key: storageKey, items });
    });
    return () => {
      session.current = null;
      current.active.forEach((controller) => controller.abort());
    };
  }, [storage, storageKey]);

  async function run(botId: string, turnId: string, input: ReplayInput) {
    const current = session.current;
    const key = `${botId}:${turnId}`;
    if (!current || current.key !== storageKey || current.active.has(key)) return;
    const controller = new AbortController();
    current.active.set(key, controller);
    const update = (state: ChatReplayState) => {
      setEntries((previous) => ({ key: storageKey, states: { ...previous?.states, [key]: state } }));
    };
    update({ status: "loading" });
    const timeout = globalThis.setTimeout(() => controller.abort(), 30_000);
    try {
      const value = await requestKalshiReplay(url, input, controller.signal, accessToken);
      const summary = kalshiReplaySummary.safeParse(value);
      if (!summary.success) throw new Error("Diskari could not read the Kalshi replay.");
      if (session.current !== current) return;
      update({ status: "finished", summary: summary.data, input });
      current.saved = current.saved.then(async (items) => {
        const compact = { ...summary.data, markets: summary.data.markets.map(({ trades, ...market }) => market) };
        const next = [{ key, summary: compact }, ...items.filter((item) => item.key !== key)].slice(0, 30);
        if (session.current === current) setSaved({ key: storageKey, items: next });
        try {
          await storage.write(storageKey, JSON.stringify(next));
        } catch {
          // The result remains available for this session.
        }
        return next;
      });
    } catch (error) {
      if (session.current !== current) return;
      const message = controller.signal.aborted ? "Kalshi replay timed out. Try again."
        : error instanceof Error && error.name === "Error" ? error.message : "Kalshi replay couldn’t load. Try again.";
      update({ status: "error", message, input });
    } finally {
      globalThis.clearTimeout(timeout);
      current.active.delete(key);
    }
  }

  function result(botId: string, turnId: string): ChatReplayState | undefined {
    const key = `${botId}:${turnId}`;
    const entry = entries?.key === storageKey ? entries.states[key] : undefined;
    const previous = saved?.key === storageKey ? saved.items.find((item) => item.key === key) : undefined;
    return entry ?? (previous ? { status: "finished", summary: previous.summary } : undefined);
  }

  return { run, result };
}
