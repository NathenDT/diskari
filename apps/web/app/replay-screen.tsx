"use client";

import { ChevronDown, Clock3, Download, FileUp, History, Play, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  blankImport, csvTemplate, formatMoney, formatUtcInput, importMarket, marketSourceLabel,
  marketSourceShort, maxCsvBytes, type ImportDetails, type Market, type ReplayChartData,
} from "@diskari/core";
import { botKalshiTarget, btc15mBot, localId, replayVersionLabel, useReplaySetup, type RunView, type WorkspaceModel } from "@diskari/workspace";
import { KalshiMarket } from "./kalshi-market";
import { ReplayChart } from "./chart";
import { SeriesReplay } from "./series-replay";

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

function ResultPanel({ run, chart, original = false }: { run: RunView; chart: ReplayChartData; original?: boolean }) {
  const { result, revision, market } = run;
  return <section className="panel result-panel">
    <div className="panel-heading">
      <div><h2 tabIndex={-1}>{original ? "Original" : replayVersionLabel(revision.number)} result</h2>
        <p>{market.label} · {marketSourceLabel(market.source)}</p></div>
    </div>
    <div className="result-metrics">
      <div className="replay-net"><span>Simulated net P&L</span><strong className={result.netPnl < 0 ? "negative" : "positive"}>{formatMoney(result.netPnl, true)}</strong></div>
      <div><span>Max drawdown</span><strong>{formatMoney(result.drawdown)}</strong></div>
      <div><span>Simulated fills</span><strong>{result.fillCount}</strong></div>
    </div>
    <ReplayChart chart={chart} />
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

export function ReplayScreen({ model, imports, addImport, editBot, scoped = false, syntheticMarket }: {
  model: WorkspaceModel; imports: Market[]; addImport: (market: Market) => void; editBot: () => void;
  scoped?: boolean; syntheticMarket?: Market;
}) {
  const router = useRouter();
  const { bot } = model;
  const replay = useReplaySetup(bot, imports, model.record, {
    draft: scoped ? (model.validation.success ? model.validation.data : null) : undefined,
    syntheticMarket,
    selectedVersion: bot && model.replayVersions[bot.id],
    onVersion: bot && ((version) => model.setReplayVersion(bot.id, version)),
  });
  const resultRef = useRef<HTMLDivElement>(null);
  const botSelect = useRef<HTMLSelectElement>(null);
  const marketSelect = useRef<HTMLSelectElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const runId = replay.results[0]?.primary.id;

  useEffect(() => {
    if (!runId) return;
    const heading = resultRef.current?.querySelector("h2");
    if (!heading) return;
    heading.focus({ preventScroll: true });
    if (window.innerHeight - heading.getBoundingClientRect().top < 360) heading.scrollIntoView?.({ block: "start" });
  }, [runId]);
  useEffect(() => {
    if (replay.error) errorRef.current?.focus();
  }, [replay.error]);

  if (!bot) return <p className="notice">Create a bot before running a replay.</p>;
  const seriesTarget = botKalshiTarget(bot);
  const seriesTicker = seriesTarget?.kind === "series" ? seriesTarget.ticker : "";
  const recent = scoped ? model.state.runs.filter((run) => run.botId === bot.id) : model.state.runs;
  const comparisonRevisions = bot.revisions.filter(({ number }) => number !== replay.version);
  const { originalComparison, originalVersion } = replay;
  const latestRun = replay.results[0];
  const missingSuggestedMarket = scoped && !syntheticMarket && !seriesTarget
    && !replay.available.some((market) => market.id === bot.suggestedMarketId);

  function loadMarket(market: Market) {
    addImport(market);
    replay.selectMarket(market);
    replay.closeTool();
    marketSelect.current?.focus();
  }

  return <div className="screen-stack replay-workspace">
    {!scoped && <div className="button-row"><button type="button" className="secondary-button" onClick={editBot}>Back to bot</button></div>}
    <section className={`panel replay-settings${replay.collapsed ? " replay-settings-collapsed" : ""}`} aria-labelledby="configure-replay">
      {scoped ? <div className="panel-heading"><h2 id="configure-replay">Quote history</h2></div>
        : <h2 className="sr-only" id="configure-replay">Configure replay</h2>}
      {replay.collapsed && <div className="replay-setup-summary">
        <p><strong>{bot.draft.name || "Untitled strategy"}</strong> · {replayVersionLabel(replay.version)}
          {originalComparison ? " vs original" : replay.comparison > 0 && ` vs ${replay.comparison}`}</p>
        <button className="text-button" type="button" aria-controls="replay-editor" aria-expanded={false} onClick={() => {
          replay.edit();
          window.requestAnimationFrame(() => (botSelect.current ?? marketSelect.current)?.focus());
        }}>Edit setup</button>
      </div>}
      <div className="replay-editor" id="replay-editor">
        {missingSuggestedMarket && <p className="notice">This bot’s original quote history is unavailable. Choose a sample, look up a Kalshi market, or import a CSV.</p>}
        {!replay.canRun && <p className="notice">{scoped ? "Complete your draft rules to run a replay." : "This bot needs a saved revision."} <button className="text-button" onClick={editBot}>Open strategy editor</button></p>}
        <form onSubmit={(event) => { event.preventDefault(); replay.run(); }}>
          <div className="replay-primary-fields">
            {!scoped && <label className="field-label">Bot<span className="select-wrap"><select ref={botSelect} value={bot.id} onChange={(event) => model.select(event.target.value)}>
              {model.state.bots.map((item) => <option key={item.id} value={item.id}>{item.draft.name || "Untitled strategy"}</option>)}
            </select><ChevronDown size={14} /></span></label>}
            {syntheticMarket ? <p className="text-muted">{syntheticMarket.label} · Settled round · Started {formatUtcInput(syntheticMarket.quotes[0].time).replace("T", " ")} UTC</p>
              : <label className="field-label">Historical market<span className="select-wrap"><select ref={marketSelect} value={replay.market.id}
              onChange={(event) => {
                const next = replay.available.find((item) => item.id === event.target.value);
                if (next) replay.selectMarket(next);
              }}>
              {replay.available.map((item) => <option key={item.id} value={item.id}>{item.label} ({marketSourceShort(item.source)})</option>)}
            </select><ChevronDown size={14} /></span></label>}
            <label className="field-label">Strategy revision<span className="select-wrap"><select value={replay.version} onChange={(event) => replay.setVersion(Number(event.target.value))}>
              {scoped ? <option value={0}>Draft</option> : !bot.revisions.length && <option value={0}>No saved revision</option>}
              {bot.revisions.map(({ number }) => <option key={number} value={number}>Version {number}</option>)}
            </select><ChevronDown size={14} /></span></label>
            {comparisonRevisions.length > 0 && <label className="field-label">Compare with<span className="select-wrap"><select value={replay.comparison}
              onChange={(event) => replay.setComparison(Number(event.target.value))}>
              <option value={0}>Single revision</option>
              {comparisonRevisions.map(({ number }) => <option key={number} value={number}>Version {number}</option>)}
            </select><ChevronDown size={14} /></span></label>}
            <button className="primary-button replay-run" type="submit" disabled={!replay.canRun || !model.ready}>
              <Play size={16} aria-hidden="true" />{replay.comparison ? "Compare revisions" : "Run replay"}
            </button>
          </div>
          <div className="replay-advanced form-grid" id="replay-advanced" hidden={!replay.advanced}>
            <label className="field-label">From (UTC)<input type="datetime-local" step="0.001" value={replay.settings.from}
              onChange={(event) => replay.updateSetting("from", event.target.value)} /></label>
            <label className="field-label">To (UTC)<input type="datetime-local" step="0.001" value={replay.settings.to}
              onChange={(event) => replay.updateSetting("to", event.target.value)} /></label>
            <label className="field-label">Starting cash (USD)<input inputMode="decimal" value={replay.settings.cash}
              onChange={(event) => replay.updateSetting("cash", event.target.value)} /></label>
            <label className="field-label">Simulated fee per contract (USD)<input inputMode="decimal" value={replay.settings.fee}
              onChange={(event) => replay.updateSetting("fee", event.target.value)} /></label>
          </div>
          {replay.error && <p ref={errorRef} tabIndex={-1} role="alert" className="notice error">{replay.error}</p>}
          {originalVersion !== undefined && <div className="button-row">
            <button type="button" className="secondary-button" disabled={!model.ready} onClick={replay.runOriginal}>Compare with original</button>
            {replay.version === 0 && <span className="text-muted">Uses saved {replayVersionLabel(originalVersion).toLowerCase()}.</span>}
          </div>}
          <div className="replay-tools">
            <button type="button" className="text-button" aria-expanded={replay.advanced} aria-controls="replay-advanced"
              onClick={replay.toggleAdvanced}>Advanced settings</button>
            {!syntheticMarket && <><button type="button" className="text-button" aria-expanded={replay.tool === "csv"} aria-controls="replay-source"
              onClick={() => replay.toggleTool("csv")}>Import CSV</button>
            <button type="button" className="text-button" aria-expanded={replay.tool === "kalshi"} aria-controls="replay-source"
              onClick={() => replay.toggleTool("kalshi")}>Kalshi lookup</button></>}
          </div>
        </form>
        <div id="replay-source" hidden={!replay.tool}>
          {replay.tool === "csv" && <ImportForm onImport={loadMarket} />}
          {replay.tool === "kalshi" && <KalshiMarket series={seriesTicker} showSignal={bot.id === btc15mBot.id} onLoad={loadMarket} />}
        </div>
      </div>
    </section>
    {!syntheticMarket && <SeriesReplay key={bot.id} ready={model.ready} setup={replay.seriesSetup} />}
    {latestRun && <div className="replay-results" ref={resultRef}>
      {replay.previousResult && <p className="notice" role="status">{originalComparison
        ? "This comparison is out of date. Compare with original again to update it."
        : "Showing the previous replay. Run the current setup to update these results."}</p>}
      {originalComparison && <section className="panel screen-stack" aria-labelledby="original-comparison">
        <div className="panel-heading"><div>
          <h2 id="original-comparison" tabIndex={-1}>{replayVersionLabel(latestRun.revision.number)} vs original</h2>
          <p>Original {originalComparison.source.name} by @{originalComparison.source.creator}</p>
          <p>{latestRun.market.label} · {marketSourceLabel(latestRun.market.source)}</p>
          <p>{formatUtcInput(latestRun.primary.from).replace("T", " ")} – {formatUtcInput(latestRun.primary.to).replace("T", " ")} UTC</p>
          <p>{formatMoney(latestRun.primary.cash)} starting cash · {formatMoney(latestRun.primary.fee)} fee per contract fill</p>
        </div></div>
        <h3>Strategy changes</h3>
        {originalComparison.changes.length === 0 ? <p className="text-muted">No strategy changes.</p>
          : <dl className="changes">{originalComparison.changes.map(({ label, before, after }) => <div key={label}>
            <dt>{label}</dt>
            <dd><span>Original · {before || "—"}</span><span>{replayVersionLabel(latestRun.revision.number)} · {after || "—"}</span></dd>
          </div>)}</dl>}
        {!syntheticMarket && !replay.previousResult && <div className="button-row">
          <button className="secondary-button" type="button" onClick={() => {
            const share = replay.shareComparison();
            if (!share) return;
            const id = localId();
            model.setComparisonShare({ ...share, id });
            router.push(`/feed?comparison=${id}`);
          }}><Send size={16} /> Share tested revision</button>
        </div>}
      </section>}
      {replay.results.length === 2 && <p className="notice comparison-summary">
        {replayVersionLabel(latestRun.revision.number)} minus {originalComparison ? "original" : `version ${replay.results[1].revision.number}`} in simulated net P&L
        <strong>{formatMoney(latestRun.result.netPnl - replay.results[1].result.netPnl, true)}</strong>
      </p>}
      <div className={replay.results.length > 1 ? "results-grid" : "screen-stack"}>
        {replay.results.map((run, index) => <ResultPanel key={run.primary.id} run={run} chart={replay.charts[index]}
          original={Boolean(originalComparison) && index === 1} />)}
      </div>
    </div>}
    {recent.length > 0 && <section className="panel recent-runs">
      <div className="panel-heading"><span className="feature-icon"><History size={16} aria-hidden="true" /></span><div><h2>Recent replays</h2><p>Summaries saved on this device</p></div></div>
      <ul>{recent.slice(0, 12).map((run) => <li key={run.id}><Clock3 size={16} />
        <div><strong>{run.strategyName} · {replayVersionLabel(run.revision)}</strong><span>{run.market} · {marketSourceLabel(run.source)}</span></div>
        <strong className={run.netPnl < 0 ? "negative" : "positive"}>{formatMoney(run.netPnl, true)}</strong></li>)}</ul>
    </section>}
  </div>;
}
