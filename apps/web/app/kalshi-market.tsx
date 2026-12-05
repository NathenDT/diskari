"use client";

import { Activity, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { KalshiSeriesSnapshot, Market } from "@diskari/core";
import { kalshiMarketChoices, kalshiQuotePreview, requestKalshiMarket } from "@diskari/workspace";

const marketsUrl = "/api/kalshi/markets";

export function KalshiMarket({ series: preset = "", showSignal = false, compact = false, onLoad }: {
  series?: string; showSignal?: boolean; compact?: boolean; onLoad?: (market: Market) => void;
}) {
  const [draft, setDraft] = useState(preset);
  const [series, setSeries] = useState(preset);
  const [snapshot, setSnapshot] = useState<KalshiSeriesSnapshot | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [ticker, setTicker] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const historyRequest = useRef<AbortController | null>(null);

  useEffect(() => () => historyRequest.current?.abort(), []);

  useEffect(() => {
    setDraft(preset);
    setSeries(preset);
    setTicker("");
    setSnapshot(null);
  }, [preset]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const body = await requestKalshiMarket(marketsUrl, {
          series, ...(compact ? { snapshot: "quote" } : {}),
        }, controller.signal);
        if (controller.signal.aborted) return;
        if (!("configured" in body)) throw new Error("The Kalshi market could not be loaded.");
        setSnapshot(body);
        setError("");
        const choices = kalshiMarketChoices(body);
        setTicker((selected) => choices.some(({ value }) => value === selected) ? selected : choices[0]?.value ?? "");
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "The Kalshi market could not be loaded.");
      }
    }
    void load();
    if (!series) return () => controller.abort();
    const timer = window.setInterval(() => void load(), compact ? 15_000 : 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [series, compact, refresh]);

  function cancelHistory() {
    historyRequest.current?.abort();
    historyRequest.current = null;
    setBusy(false);
    setActionError("");
  }

  function applySeries(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = draft.trim().toUpperCase();
    cancelHistory();
    setSeries(next);
    setRefresh((value) => value + 1);
    setTicker("");
    setSnapshot(null);
    setError("");
  }

  async function loadHistory() {
    if (!ticker || !onLoad) return;
    cancelHistory();
    const controller = new AbortController();
    historyRequest.current = controller;
    setBusy(true);
    try {
      const body = await requestKalshiMarket(marketsUrl, { ticker }, controller.signal);
      if (controller.signal.aborted) return;
      if (!("market" in body)) throw new Error("That market history could not be loaded.");
      onLoad(body.market);
    } catch (cause) {
      if (!controller.signal.aborted) setActionError(cause instanceof Error ? cause.message : "That market history could not be loaded.");
    } finally {
      if (historyRequest.current === controller) {
        historyRequest.current = null;
        setBusy(false);
      }
    }
  }

  const current = snapshot?.configured ? snapshot.current : null;
  const choices = kalshiMarketChoices(snapshot);
  const draftMatches = draft.trim().toUpperCase() === series;
  const quote = kalshiQuotePreview(current, showSignal);

  return <section className={compact ? "panel chat-kalshi-quote" : "panel replay-market"} aria-label={compact ? "Kalshi quote snapshot" : undefined}>
    <div className="panel-heading">
      <span className="feature-icon"><Activity size={16} aria-hidden="true" /></span>
      <div>
        <h2>{compact ? series : "Kalshi market"}</h2>
        <p>{quote ? `${quote.title} · ${quote.timeToClose}` : compact ? "Kalshi quote snapshot" : "Load any series to see its open contract"}</p>
      </div>
    </div>
    {!compact && <form className="key-form" onSubmit={applySeries}>
      <label className="field-label">Series ticker
        <input value={draft} autoCapitalize="characters" spellCheck={false} placeholder="e.g. KXBTC15M"
          onChange={(event) => { cancelHistory(); setDraft(event.target.value); }} />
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
    {quote && <div className="live-prices">
      <div className={`live-price ${quote.signal === "yes" ? "hot" : ""}`}><span>YES bid / ask</span><strong>{quote.yes}</strong></div>
      <div className={`live-price ${quote.signal === "no" ? "hot" : ""}`}><span>NO bid / ask</span><strong>{quote.no}</strong></div>
    </div>}
    {quote?.signalText && <p className="key-status">{quote.signalText}</p>}
    {onLoad && draftMatches && choices.length > 0 && <div className="editor-footer">
      <label className="field-label">Market window<span className="select-wrap"><select value={ticker}
        onChange={(event) => { cancelHistory(); setTicker(event.target.value); }}>
        {choices.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </select><ChevronDown size={14} /></span></label>
      <button className="secondary-button" type="button" disabled={busy || !ticker} onClick={() => void loadHistory()}>
        {busy ? "Loading…" : "Load into replay"}
      </button>
    </div>}
  </section>;
}
