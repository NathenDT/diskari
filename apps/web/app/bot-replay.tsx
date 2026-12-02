"use client";

import { formatMoney, formatUtcInput, kalshiReplaySummary, type KalshiReplaySummary, type KalshiTarget, type StrategySpec } from "@diskari/core";
import { useEffect, useRef, useState } from "react";

type ReplayInput = { target: KalshiTarget; strategy: StrategySpec };
type SavedReplay = { key: string; summary: KalshiReplaySummary };
type ReplayState = { status: "loading" } | { status: "error"; message: string; input: ReplayInput }
  | { status: "finished"; summary: KalshiReplaySummary; input?: ReplayInput };

function readReplays(storageKey: string): SavedReplay[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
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

export function useChatReplays(accountId: string) {
  const storageKey = `diskari.chat-replays.v1:${accountId}`;
  const [saved, setSaved] = useState<SavedReplay[]>([]);
  const [entries, setEntries] = useState<Record<string, ReplayState>>({});
  const active = useRef(new Map<string, AbortController>());

  useEffect(() => {
    const requests = active.current;
    setSaved(readReplays(storageKey));
    return () => {
      requests.forEach((controller) => controller.abort());
      requests.clear();
    };
  }, [storageKey]);

  async function run(botId: string, turnId: string, input: ReplayInput) {
    const key = `${botId}:${turnId}`;
    if (active.current.has(key)) return;
    const controller = new AbortController();
    active.current.set(key, controller);
    setEntries((current) => ({ ...current, [key]: { status: "loading" } }));
    const timeout = window.setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch("/api/kalshi/replay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      const value = await response.json();
      if (!response.ok) throw new Error(typeof value?.error === "string" ? value.error : "Kalshi replay failed.");
      const summary = kalshiReplaySummary.parse(value);
      if (active.current.get(key) !== controller) return;
      setEntries((current) => ({ ...current, [key]: { status: "finished", summary, input } }));
      try {
        const next = [{ key, summary }, ...readReplays(storageKey).filter((item) => item.key !== key)].slice(0, 30);
        window.localStorage.setItem(storageKey, JSON.stringify(next));
        setSaved(next);
      } catch {
        // The result is still visible for this session if storage is unavailable.
      }
    } catch (error) {
      if (active.current.get(key) !== controller) return;
      const message = controller.signal.aborted ? "Kalshi replay timed out. Try again."
        : error instanceof Error && error.name === "Error" ? error.message : "Kalshi replay couldn’t load. Try again.";
      setEntries((current) => ({ ...current, [key]: { status: "error", message, input } }));
    } finally {
      window.clearTimeout(timeout);
      if (active.current.get(key) === controller) active.current.delete(key);
    }
  }

  function result(botId: string, turnId: string): ReplayState | undefined {
    const key = `${botId}:${turnId}`;
    const previous = saved.find((item) => item.key === key);
    return entries[key] ?? (previous ? { status: "finished", summary: previous.summary } : undefined);
  }

  return { run, result };
}

export function BotReplay({ state, retry }: { state?: ReplayState; retry: (input: ReplayInput) => void }) {
  if (!state) return <p className="text-muted">Replay details are unavailable on this device.</p>;
  if (state.status === "loading") return <p role="status" className="text-muted">Replaying settled Kalshi markets…</p>;
  if (state.status === "error") return <div className="chat-replay">
    <p role="alert">{state.message}</p>
    <button type="button" className="secondary-button" onClick={() => retry(state.input)}>Retry replay</button>
  </div>;

  const { summary, input } = state;
  const pnl = summary.markets.reduce((total, market) => total + market.netPnl, 0);
  const fills = summary.markets.reduce((total, market) => total + market.fills, 0);
  return <section className="chat-replay" aria-label="Kalshi replay results">
    <div>
      <h2>Historical replay</h2>
      <p className="text-muted">{summary.target.ticker} · {summary.markets.length} {summary.markets.length === 1 ? "market" : "markets"} replayed</p>
    </div>
    {summary.markets.length > 0 ? <>
      <dl className="chat-replay-metrics">
        <div><dt>Simulated net P&amp;L</dt><dd className={pnl < 0 ? "negative" : pnl > 0 ? "positive" : undefined}>{formatMoney(pnl, true)}</dd></div>
        <div><dt>Simulated fills</dt><dd>{fills}</dd></div>
      </dl>
      <div className="chat-replay-markets">
        {summary.markets.map((market) => <details key={market.ticker}>
          <summary><span>{market.ticker}</span> <strong>{formatMoney(market.netPnl, true)}</strong></summary>
          <p>{market.title}</p>
          <p><time dateTime={new Date(market.from).toISOString()}>{formatUtcInput(market.from).replace("T", " ")}</time>
            {" – "}<time dateTime={new Date(market.to).toISOString()}>{formatUtcInput(market.to).replace("T", " ")}</time> UTC</p>
          <p>Settled {market.outcome.toUpperCase()} · {market.fills} {market.fills === 1 ? "fill" : "fills"} · {formatMoney(market.drawdown)} max drawdown</p>
        </details>)}
      </div>
    </> : <p>No usable settled market history was available.</p>}
    {summary.skipped.length > 0 && <details className="chat-replay-skipped">
      <summary>{summary.skipped.length} {summary.skipped.length === 1 ? "market" : "markets"} skipped</summary>
      <ul>{summary.skipped.map(({ ticker, reason }) => <li key={ticker}>{ticker} · {reason}</li>)}</ul>
    </details>}
    <p className="text-muted">One-minute Kalshi bid/ask candles. Fills use the next available quote. Each market starts with {formatMoney(summary.cash)} in simulated cash and a {formatMoney(summary.fee)} fee per contract fill.</p>
    {input && (!summary.markets.length || summary.skipped.length > 0) &&
      <button type="button" className="secondary-button" onClick={() => retry(input)}>Retry replay</button>}
  </section>;
}
