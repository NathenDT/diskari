"use client";

import { Activity } from "lucide-react";
import { useMemo, useState } from "react";
import {
  paperActivityLabel, paperPercent, paperReturnChart, paperReturnPercent, paperSignedPercent, paperStatusLabel,
  usePaperDeployment, type WorkspaceModel,
} from "@diskari/workspace";
import { createClient } from "../utils/supabase/client";
import { PaperReturnChart } from "./chart";

export function PaperDeployment({ model, onDeploymentChange }: { model: WorkspaceModel; onDeploymentChange: () => void }) {
  const client = useMemo(createClient, []);
  const paper = usePaperDeployment(client, model, { url: "/api/kalshi/markets" }, onDeploymentChange);
  const [ticker, setTicker] = useState("");
  const chart = useMemo(() => paperReturnChart(paper.activity), [paper.activity]);
  if (!model.latest) return null;
  if (!paper.loaded) return paper.error ? <p role="alert" className="notice error">{paper.error}</p> : null;

  const { activeRun, currentRun, savedTarget } = paper;
  const quote = paper.selectedRun?.id === currentRun?.id ? paper.activity[0] : undefined;
  const canStart = !activeRun || activeRun.revision_number !== model.latest.number;
  return <section className="panel paper-deployment" aria-label="Paper trading">
    <div className="panel-heading">
      <span className="feature-icon"><Activity size={18} aria-hidden="true" /></span>
      <div>
        <h2>Paper trading</h2>
        {currentRun && <p>{paperStatusLabel[currentRun.status]} · Version {currentRun.revision_number} · {currentRun.market_ticker ?? currentRun.target.ticker}</p>}
      </div>
    </div>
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
        onClick={paper.begin} disabled={paper.busy}>{activeRun ? "Deploy latest revision" : "Deploy for paper trading"}</button>}
      {activeRun && <button type="button" className="secondary-button" disabled={paper.busy} onClick={() => void paper.change("stop")}>
        Stop paper trading
      </button>}
    </div>
    {paper.error && <p className="notice error" role="alert">{paper.error}</p>}
    {currentRun && <details className="paper-history">
      <summary>Paper activity</summary>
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
            <span>{entry.market_side.toUpperCase()} {paperPercent(entry.market_percent)}
              {entry.move_points !== null && ` (${paperSignedPercent(entry.move_points, " pp")})`} · Return {paperReturnPercent(entry.return_percent)}</span>
          </li>)}</ul>
        </details>
      </div>}
    </details>}
  </section>;
}
