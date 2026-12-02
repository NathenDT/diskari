"use client";

import { Activity, ChevronDown } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { dollarUnits, favoriteSide, type Market } from "@diskari/core";

type Current = {
  ticker: string;
  title: string;
  closeTime: number;
  minutesToClose: number;
  yesBid: number | null;
  yesAsk: number | null;
};
type Recent = { ticker: string; title: string; closeTime: number; result: "yes" | "no" | "" };
type Snapshot = { configured: false } | { configured: true; series: string | null; current: Current | null; recent: Recent[] };

function cents(units: number) {
  return `${(units / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}¢`;
}

function remaining(minutes: number) {
  if (minutes <= 0) return "Closed";
  const total = Math.max(0, Math.round(minutes * 60));
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s to close`;
}

export function KalshiMarket({ series: preset = "", showSignal = false, compact = false, onLoad }: {
  series?: string; showSignal?: boolean; compact?: boolean; onLoad?: (market: Market) => void;
}) {
  const [draft, setDraft] = useState(preset);
  const [series, setSeries] = useState(preset);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [ticker, setTicker] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDraft(preset);
    setSeries(preset);
    setTicker("");
    setSnapshot(null);
  }, [preset]);

  useEffect(() => {
    let running = true;
    async function load() {
      try {
        const params = new URLSearchParams();
        if (series) params.set("series", series);
        if (compact) params.set("snapshot", "quote");
        const response = await fetch(`/api/kalshi/markets${params.size ? `?${params}` : ""}`);
        const body = await response.json() as Snapshot & { error?: string };
        if (!response.ok) throw new Error(body.error || "The Kalshi market could not be loaded.");
        if (!running) return;
        setSnapshot(body);
        setError("");
        if (body.configured && body.current) setTicker((selected) => selected || body.current?.ticker || "");
      } catch (cause) {
        if (running) setError(cause instanceof Error ? cause.message : "The Kalshi market could not be loaded.");
      }
    }
    void load();
    if (!series) return () => { running = false; };
    const timer = window.setInterval(() => void load(), compact ? 15_000 : 5000);
    return () => { running = false; window.clearInterval(timer); };
  }, [series, compact]);

  function applySeries(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSeries(draft.trim().toUpperCase());
    setTicker("");
    setSnapshot(null);
    setError("");
  }

  async function loadHistory() {
    if (!ticker || !onLoad) return;
    setBusy(true);
    setActionError("");
    try {
      const response = await fetch(`/api/kalshi/markets?ticker=${encodeURIComponent(ticker)}`);
      const body = await response.json() as { market?: Market; error?: string };
      if (!response.ok || !body.market) throw new Error(body.error || "That market history could not be loaded.");
      onLoad(body.market);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "That market history could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  const current = snapshot?.configured ? snapshot.current : null;
  const recent = snapshot?.configured ? snapshot.recent : [];
  const choices = [
    ...(current ? [{ ticker: current.ticker, title: current.title }] : []),
    ...recent.filter((item) => item.ticker !== current?.ticker),
  ];
  const signal = showSignal && current && typeof current.yesBid === "number" && typeof current.yesAsk === "number"
    ? favoriteSide(current.yesBid, current.yesAsk, current.minutesToClose) : null;

  return <section className={compact ? "panel chat-kalshi-quote" : "panel replay-market"} aria-label={compact ? "Kalshi quote snapshot" : undefined}>
    <div className="panel-heading">
      <span className="feature-icon"><Activity size={16} aria-hidden="true" /></span>
      <div>
        <h2>{compact ? series : "Kalshi market"}</h2>
        <p>{current ? `${current.title} · ${remaining(current.minutesToClose)}` : compact ? "Kalshi quote snapshot" : "Load any series to see its open contract"}</p>
      </div>
    </div>
    {!compact && <form className="key-form" onSubmit={applySeries}>
      <label className="field-label">Series ticker
        <input value={draft} autoCapitalize="characters" spellCheck={false} placeholder="e.g. KXBTC15M"
          onChange={(event) => setDraft(event.target.value)} />
      </label>
      <div className="button-row">
        <button className="secondary-button" type="submit" disabled={!draft.trim()}>Load series</button>
      </div>
    </form>}
    {snapshot?.configured === false && <p className="notice">Live Kalshi markets are not configured for this app.</p>}
    {!snapshot && !error && series && <p className="text-muted">Loading {series}…</p>}
    {error && <p className="notice error">{error}</p>}
    {actionError && <p className="notice error" role="alert">{actionError}</p>}
    {snapshot?.configured && series && !current && !error && <p className="text-muted">No open contract in {series}.</p>}
    {current && <div className="live-prices">
      <div className={`live-price ${signal === "yes" ? "hot" : ""}`}><span>YES bid / ask</span>
        <strong>{current.yesBid === null || current.yesAsk === null ? "—" : `${cents(current.yesBid)} / ${cents(current.yesAsk)}`}</strong></div>
      <div className={`live-price ${signal === "no" ? "hot" : ""}`}><span>NO bid / ask</span>
        <strong>{current.yesBid === null || current.yesAsk === null ? "—" : `${cents(dollarUnits - current.yesAsk)} / ${cents(dollarUnits - current.yesBid)}`}</strong></div>
    </div>}
    {showSignal && current && <p className="key-status">{signal ? `This strategy would buy ${signal.toUpperCase()}.` : current.yesBid === null ? "Waiting for a quote." : "Neither side is above 95¢ in the last 2.5 minutes."}</p>}
    {onLoad && snapshot?.configured && choices.length > 0 && <div className="editor-footer">
      <label className="field-label">Market window<span className="select-wrap"><select value={ticker} onChange={(event) => setTicker(event.target.value)}>
        {choices.map((item) => <option key={item.ticker} value={item.ticker}>{item.title}</option>)}
      </select><ChevronDown size={14} /></span></label>
      <button className="secondary-button" type="button" disabled={busy || !ticker} onClick={() => void loadHistory()}>
        {busy ? "Loading…" : "Load into replay"}
      </button>
    </div>}
  </section>;
}
