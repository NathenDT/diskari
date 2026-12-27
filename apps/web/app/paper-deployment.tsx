"use client";

import { Activity } from "lucide-react";
import { useMemo, useState } from "react";
import {
  paperActivityLabel, paperPercent, paperReturnChart, paperReturnPercent, paperSignedPercent, paperStatusLabel,
  usePaperDeployment, type WorkspaceModel,
} from "@diskari/workspace";
import { createClient } from "../utils/supabase/client";
import { BotDialog } from "./bot-dialog";
import { PaperReturnChart } from "./chart";

export function PaperDeployment({ model, deployedCount, onDeploymentChange }: {
  model: WorkspaceModel; deployedCount?: number; onDeploymentChange: () => void;
}) {
  const client = useMemo(createClient, []);
  const paper = usePaperDeployment(client, model, { url: "/api/kalshi/markets" }, onDeploymentChange);
  const [ticker, setTicker] = useState("");
  const [stopRun, setStopRun] = useState<string>();
  const [stopped, setStopped] = useState(false);
  const chart = useMemo(() => paperReturnChart(paper.activity), [paper.activity]);
  if (!model.latest) return <section className="panel paper-deployment" aria-label="Paper trading">
    <h2>Paper trading</h2>
    <p className="text-muted">Save a strategy revision to deploy this bot.</p>
  </section>;
  if (!paper.loaded) return <section className="panel paper-deployment" aria-label="Paper trading">
    <h2>Paper trading</h2>
    <p className="text-muted">Saved version {model.latest.number} · {paper.savedTarget?.ticker ?? "Choose a Kalshi target"}</p>
    {paper.error ? <>
      <p role="alert" className="notice error">{paper.error}</p>
      <button type="button" className="secondary-button" onClick={paper.retryHistory}>Retry paper activity</button>
    </> : <p role="status">Loading paper runs…</p>}
  </section>;

  const { activeRun, currentRun, savedTarget } = paper;
  const quote = paper.selectedRun?.id === currentRun?.id ? paper.activity[0] : undefined;
  const canStart = !activeRun || activeRun.revision_number !== model.latest.number;
  return <section className="panel paper-deployment" aria-label="Paper trading">
    <div className="panel-heading">
      <span className="feature-icon"><Activity size={18} aria-hidden="true" /></span>
      <div>
        <h2>Paper trading</h2>
        {currentRun
          ? <p>{activeRun ? paperStatusLabel[currentRun.status] : "Not deployed"} · Version {currentRun.revision_number} · {currentRun.market_ticker ?? currentRun.target.ticker}</p>
          : <p>Not deployed</p>}
      </div>
    </div>
    <p className="text-muted">Saved version {model.latest.number} · {savedTarget ? `${savedTarget.title} (${savedTarget.ticker})` : "Choose a Kalshi target"}</p>
    {model.dirty && <p className="text-muted">Save your draft to include its changes in a paper run.</p>}
    {deployedCount !== undefined && <p className="text-muted">{deployedCount} deployed</p>}
    {quote && <p className="paper-metrics">
      <span>{quote.market_side.toUpperCase()} price <strong>{paperPercent(quote.market_percent)}</strong></span>
      {quote.move_points !== null && <span>Move <strong>{paperSignedPercent(quote.move_points, " pp")}</strong></span>}
      <span>Bot return <strong>{paperReturnPercent(quote.return_percent)}</strong></span>
    </p>}
    {(paper.confirming || paper.firstPrompt) && <>
      <p>{savedTarget
        ? `Deploy version ${model.latest.number} for paper trading on ${savedTarget.title}?`
        : "Deploy this bot for paper trading?"}</p>
      {paper.confirming && !savedTarget ? <form className="button-row paper-target" onSubmit={(event) => {
        event.preventDefault();
        void paper.chooseMarket(ticker);
      }}>
        <label className="field-label">Kalshi market or series ticker
          <input value={ticker} onChange={(event) => setTicker(event.target.value)} maxLength={80} />
        </label>
        <button type="submit" className="primary-button" disabled={!ticker.trim() || paper.busy || model.syncStatus !== "saved"}>
          Save market
        </button>
        <button type="button" className="secondary-button" disabled={paper.busy} onClick={paper.dismiss}>Not now</button>
      </form> : <div className="button-row">
        <button type="button" className="primary-button" disabled={savedTarget ? !paper.canDeploy : paper.busy}
          onClick={() => savedTarget ? void paper.change("deploy") : paper.begin()}>Deploy for paper trading</button>
        <button type="button" className="secondary-button" disabled={paper.busy} onClick={paper.dismiss}>Not now</button>
      </div>}
    </>}
    <div className="button-row">
      {canStart && !paper.confirming && !paper.firstPrompt && <button type="button" className="primary-button"
        onClick={paper.begin} disabled={paper.busy}>{activeRun ? "Deploy latest revision" : currentRun ? "Deploy again" : "Deploy for paper trading"}</button>}
      {activeRun && <button type="button" className="secondary-button" disabled={paper.busy} onClick={() => {
        setStopped(false);
        setStopRun(activeRun.id);
      }}>
        Undeploy
      </button>}
    </div>
    {stopRun && <BotDialog title="Undeploy this bot?" onClose={() => { if (!paper.busy) setStopRun(undefined); }}>
      <p>Paper trading will stop. Your strategy and run history will be kept.</p>
      {paper.error && <p className="notice error" role="alert">{paper.error}</p>}
      {activeRun && activeRun.id !== stopRun && <p role="alert">The deployed run changed. Cancel and review the current run.</p>}
      <div className="button-row bot-dialog-actions">
        <button type="button" className="secondary-button" disabled={paper.busy} onClick={() => setStopRun(undefined)}>Cancel</button>
        <button type="button" className="undeploy-button" disabled={paper.busy || activeRun?.id !== stopRun}
          onClick={() => void paper.change("stop", stopRun).then((success) => {
            if (success) { setStopRun(undefined); setStopped(true); }
          })}>{paper.busy ? "Undeploying…" : "Undeploy bot"}</button>
      </div>
    </BotDialog>}
    {stopped && !activeRun && <p role="status">Bot undeployed.</p>}
    {paper.error && !stopRun && <p className="notice error" role="alert">{paper.error}</p>}
    {paper.historyError && <button type="button" className="secondary-button" onClick={paper.retryHistory}>Retry paper activity</button>}
    {!currentRun && !paper.historyError && <p className="text-muted">No paper runs for this bot yet.</p>}
    {currentRun && <details className="paper-history">
      <summary>Paper activity</summary>
      {paper.selectedRun && <p className="text-muted">Version {paper.selectedRun.revision_number} · {paper.selectedRun.target.ticker}</p>}
      {paper.selectedRun?.status === "stopped" && <p className="text-muted">Run ended</p>}
      {paper.runs.length > 1 && <label className="field-label">Paper run
        <select value={paper.selectedRun?.id} onChange={(event) => paper.setHistoryId(event.target.value)}>
          {paper.runs.map((run) => <option key={run.id} value={run.id}>
            {new Date(run.started_at).toLocaleString()} · Version {run.revision_number}
          </option>)}
        </select>
      </label>}
      {paper.moreRuns && <button type="button" className="secondary-button" disabled={paper.pagingRuns}
        onClick={() => void paper.loadOlderRuns()}>Load earlier runs</button>}
      {chart ? <PaperReturnChart chart={chart} /> : <p className="text-muted">Waiting for the first observation.</p>}
      {paper.activity.length > 0 && <div className="paper-history-actions">
        {paper.more && <button type="button" className="secondary-button" disabled={paper.paging}
          onClick={() => void paper.loadOlder()}>Load earlier activity</button>}
        <details className="paper-log">
          <summary>Activity log</summary>
          <ul>{paper.activity.map((entry) => <li key={entry.sequence}>
            <time dateTime={entry.observed_at}>{new Date(entry.observed_at).toLocaleString()}</time>
            <span>{entry.market_ticker} · {paperActivityLabel(entry)}</span>
            {entry.trade?.trigger?.rationale && <span>{entry.trade.trigger.rationale}</span>}
            <span>{entry.market_side.toUpperCase()} {paperPercent(entry.market_percent)}
              {entry.move_points !== null && ` (${paperSignedPercent(entry.move_points, " pp")})`} · Return {paperReturnPercent(entry.return_percent)}</span>
          </li>)}</ul>
        </details>
      </div>}
    </details>}
  </section>;
}
