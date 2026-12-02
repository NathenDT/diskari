"use client";

import { BarChart3, ChevronDown, Clock3, Download, FileUp, GitCompare, History, Play } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  blankImport, csvTemplate, formatMoney, formatUtcInput, importMarket, marketRange, marketSourceLabel,
  marketSourceShort, markets, maxCsvBytes, type ImportDetails, type Market,
} from "@diskari/core";
import { btc15mBot, defaultReplay, executeRun, localId, replayInput, type RunView, type WorkspaceModel } from "@diskari/workspace";
import { KalshiMarket } from "./kalshi-market";
import { EquityChart } from "./chart";

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([csvTemplate], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "diskari-quotes-template.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ImportForm({ onImport }: { onImport: (market: Market) => void }) {
  const [details, setDetails] = useState<ImportDetails>(blankImport);
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!file) return setError("Choose a quote CSV.");
    if (file.size > maxCsvBytes) return setError("Choose a CSV under 1.5 MB.");
    setBusy(true);
    try {
      onImport(importMarket(localId(), await file.text(), details));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The file could not be opened.");
    } finally {
      setBusy(false);
    }
  }
  return <form className="import-form" onSubmit={submit}>
    <div className="form-grid">
      <label className="field-label">Market label<input value={details.label} maxLength={80}
        onChange={(event) => setDetails({ ...details, label: event.target.value })} placeholder="e.g. March rate decision" /></label>
      <label className="field-label">Market close (UTC)<input type="datetime-local" step="0.001" value={details.closeTime}
        onChange={(event) => setDetails({ ...details, closeTime: event.target.value })} /></label>
      <label className="field-label">Settlement time (optional, UTC)<input type="datetime-local" step="0.001" value={details.settlementTime}
        onChange={(event) => setDetails({ ...details, settlementTime: event.target.value })} /></label>
      <label className="field-label">Settlement outcome<span className="select-wrap"><select value={details.outcome}
        onChange={(event) => setDetails({ ...details, outcome: event.target.value as ImportDetails["outcome"] })}>
        <option value="">Unspecified</option><option value="yes">YES</option><option value="no">NO</option></select><ChevronDown size={14} /></span></label>
      <label className="field-label file-picker">Quote file<input type="file" accept=".csv,text/csv" onChange={(event) => setFile(event.target.files?.[0])} /></label>
    </div>
    <p className="text-muted">Volume is incremental per quote. Imported quotes stay on this device until you close the page.</p>
    {error && <p className="notice error" role="alert">{error}</p>}
    <div className="button-row">
      <button className="secondary-button" type="button" onClick={downloadTemplate}><Download size={16} /> CSV template</button>
      <button className="primary-button" disabled={busy} type="submit"><FileUp size={16} /> {busy ? "Importing…" : "Import quotes"}</button>
    </div>
  </form>;
}

function formatPrice(units: number) {
  return `${(units / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}¢`;
}

function ResultPanel({ run }: { run: RunView }) {
  const { result, revision, market } = run;
  return <section className="panel result-panel">
    <div className="panel-heading">
      <span className="feature-icon"><BarChart3 size={16} aria-hidden="true" /></span>
      <div><h2>Version {revision.number} result</h2><p>{market.label}</p></div>
      <span className="neutral-tag">{marketSourceLabel(market.source)}</span>
    </div>
    <div className="result-metrics">
      <div><span>Simulated net P&L</span><strong className={result.netPnl < 0 ? "negative" : "positive"}>{formatMoney(result.netPnl, true)}</strong></div>
      <div><span>Max drawdown</span><strong>{formatMoney(result.drawdown)}</strong></div>
      <div><span>Simulated fills</span><strong>{result.fillCount}</strong></div>
    </div>
    <EquityChart points={result.equity} />
    <div className="result-foot"><span>Realized P&L <strong>{formatMoney(result.realizedPnl, true)}</strong></span>
      <span>Ending equity <strong>{formatMoney(result.endingEquity)}</strong></span></div>
    {result.openPosition && <p className="notice">Open at replay end: {result.openPosition.contracts} contracts marked at {formatPrice(result.openPosition.mark)}. Unrealized P&L {formatMoney(result.openPosition.unrealizedPnl, true)}.</p>}
    <h3>Trade log <span>(UTC)</span></h3>
    {result.trades.length > 0 ? <div className="trade-scroll" tabIndex={0} aria-label="Scrollable trade log">
      <table><thead><tr><th>Time</th><th>Event</th><th>Side</th><th>Qty</th><th>Price</th><th>Fee</th><th>Realized P&L</th></tr></thead>
        <tbody>{result.trades.map((trade, index) => <tr key={index}>
          <td>{formatUtcInput(trade.time).replace("T", " ")}</td><td className="capitalize">{trade.type}</td><td>{trade.side.toUpperCase()}</td><td>{trade.contracts}</td>
          <td>{formatPrice(trade.price)}</td><td>{formatMoney(trade.fee)}</td>
          <td>{trade.realizedPnl === undefined ? "—" : formatMoney(trade.realizedPnl, true)}</td>
        </tr>)}</tbody></table></div> : <p className="text-muted">No orders filled in this range.</p>}
  </section>;
}

export function ReplayScreen({ model, imports, addImport, editBot }: {
  model: WorkspaceModel; imports: Market[]; addImport: (market: Market) => void; editBot: () => void;
}) {
  const { bot } = model;
  const availableMarkets = [...markets, ...imports];
  const [marketId, setMarketId] = useState(bot?.suggestedMarketId ?? markets[0].id);
  const market = availableMarkets.find((item) => item.id === marketId) ?? markets[0];
  const initialRange = marketRange(market);
  const [from, setFrom] = useState(formatUtcInput(initialRange.from));
  const [to, setTo] = useState(formatUtcInput(initialRange.to));
  const [cash, setCash] = useState(defaultReplay.cash);
  const [fee, setFee] = useState(defaultReplay.fee);
  const [version, setVersion] = useState(model.latest?.number ?? 0);
  const [comparison, setComparison] = useState(0);
  const [showImport, setShowImport] = useState(false);
  const [results, setResults] = useState<RunView[]>([]);
  const [error, setError] = useState("");
  if (!bot) return <p className="notice">Create a bot before running a replay.</p>;

  function selectMarket(item: Market) {
    const range = marketRange(item);
    setMarketId(item.id);
    setFrom(formatUtcInput(range.from));
    setTo(formatUtcInput(range.to));
    setError("");
  }

  function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const primary = bot.revisions.find((revision) => revision.number === version);
      if (!primary) throw new Error("Save a strategy revision before running a replay.");
      const alternate = bot.revisions.find((revision) => revision.number === comparison);
      const settings = replayInput(from, to, cash, fee);
      const next = [primary, ...(alternate && alternate !== primary ? [alternate] : [])]
        .map((revision) => executeRun(bot.id, revision, market, settings));
      model.record(next.map((item) => item.primary));
      setResults(next);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Replay failed.");
    }
  }

  return <div className="screen-stack replay-workspace">
    <KalshiMarket series={bot.kalshiSeries ?? ""} showSignal={bot.id === btc15mBot.id}
      onLoad={(item) => { addImport(item); selectMarket(item); }} />
    <section className="panel replay-settings">
      <div className="panel-heading"><span className="feature-icon"><Play size={16} aria-hidden="true" /></span>
        <div><h2>Configure replay</h2><p>Choose the revisions, date range, and simulated costs</p></div></div>
      {!model.latest && <p className="notice">This bot needs a saved revision. <button className="text-button" onClick={editBot}>Open strategy editor</button></p>}
      <form onSubmit={run}>
        <div className="form-grid">
          <label className="field-label">Bot<span className="select-wrap"><select value={bot.id} onChange={(event) => model.select(event.target.value)}>
            {model.state.bots.map((item) => <option value={item.id} key={item.id}>{item.draft.name || "Untitled strategy"}</option>)}
          </select><ChevronDown size={14} /></span></label>
          <label className="field-label">Historical market<span className="select-wrap"><select value={market.id}
            onChange={(event) => { const next = availableMarkets.find((item) => item.id === event.target.value); if (next) selectMarket(next); }}>
            {availableMarkets.map((item) => <option key={item.id} value={item.id}>{item.label} ({marketSourceShort(item.source)})</option>)}
          </select><ChevronDown size={14} /></span></label>
          <label className="field-label">Strategy revision<span className="select-wrap"><select value={version}
            onChange={(event) => { const next = Number(event.target.value); setVersion(next); if (next === comparison) setComparison(0); }}>
            {!bot.revisions.length && <option value={0}>No saved revision</option>}
            {bot.revisions.map((revision) => <option key={revision.number} value={revision.number}>Version {revision.number}</option>)}
          </select><ChevronDown size={14} /></span></label>
          <label className="field-label">Compare with<span className="select-wrap"><select value={comparison} onChange={(event) => setComparison(Number(event.target.value))}>
            <option value={0}>Single revision</option>
            {bot.revisions.filter((item) => item.number !== version).map((revision) => <option key={revision.number} value={revision.number}>Version {revision.number}</option>)}
          </select><ChevronDown size={14} /></span></label>
          <label className="field-label">From (UTC)<input type="datetime-local" step="0.001" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
          <label className="field-label">To (UTC)<input type="datetime-local" step="0.001" value={to} onChange={(event) => setTo(event.target.value)} /></label>
          <label className="field-label">Starting cash (USD)<input inputMode="decimal" value={cash} onChange={(event) => setCash(event.target.value)} /></label>
          <label className="field-label">Simulated fee per contract (USD)<input inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} /></label>
        </div>
        {error && <p role="alert" className="notice error">{error}</p>}
        <div className="editor-footer"><button type="button" className="secondary-button" aria-expanded={showImport} onClick={() => setShowImport(!showImport)}>
          <FileUp size={16} /> {showImport ? "Close import" : "Import CSV"}</button>
          <button className="primary-button" type="submit" disabled={!version || !model.ready}>
            {comparison ? <GitCompare size={16} /> : <Play size={16} />} {comparison ? "Compare revisions" : "Run replay"}
          </button></div>
      </form>
      {showImport && <ImportForm onImport={(item) => { addImport(item); selectMarket(item); setShowImport(false); }} />}
    </section>
    {results.length > 0 && <div className={results.length > 1 ? "results-grid" : "screen-stack"}>
      {results.map((run) => <ResultPanel key={run.primary.id} run={run} />)}</div>}
    {results.length === 2 && <p className="notice comparison-summary">Version {results[0].revision.number} minus version {results[1].revision.number} in simulated net P&L
      <strong>{formatMoney(results[0].result.netPnl - results[1].result.netPnl, true)}</strong></p>}
    {model.state.runs.length > 0 && <section className="panel recent-runs">
      <div className="panel-heading"><span className="feature-icon"><History size={16} aria-hidden="true" /></span><div><h2>Recent replays</h2><p>Summaries saved on this device</p></div></div>
      <ul>{model.state.runs.slice(0, 12).map((run) => <li key={run.id}><Clock3 size={16} />
        <div><strong>{run.strategyName} · v{run.revision}</strong><span>{run.market} · {marketSourceLabel(run.source)}</span></div>
        <strong className={run.netPnl < 0 ? "negative" : "positive"}>{formatMoney(run.netPnl, true)}</strong></li>)}</ul>
    </section>}
  </div>;
}
