"use client";

import { formatMoney } from "@diskari/core";
import {
  replayVersionLabel, seriesReplayCoverage, seriesReplayMetrics, seriesReplayRange, useSeriesReplay, type SeriesReplaySetup,
} from "@diskari/workspace";

export function SeriesReplay({ setup, ready }: { setup: SeriesReplaySetup; ready: boolean }) {
  const replay = useSeriesReplay(setup, "/api/kalshi/replay");
  const completed = replay.completed;
  const coverage = completed && seriesReplayCoverage(completed.result);
  return <details className="panel series-replay">
    <summary>Kalshi series replay</summary>
    <div className="screen-stack">
      <p>Bitcoin 15-minute markets (KXBTC15M)</p>
      <label className="field-label">Settled market window
        <select value={replay.hours} onChange={(event) => replay.setHours(event.target.value === "3" ? 3 : 6)}>
          <option value={3}>Last 3 hours</option>
          <option value={6}>Last 6 hours</option>
        </select>
      </label>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={!ready || !setup.revision || replay.busy}
          onClick={() => void replay.run()}>Run series replay</button>
        {replay.comparisonVersion && <button type="button" className="secondary-button" disabled={!ready || replay.busy}
          onClick={() => void replay.run(true)}>Compare series with original</button>}
      </div>
      {replay.comparisonVersion && <p className="text-muted">Comparison uses {replay.comparisonVersion.toLowerCase()} and the original strategy.</p>}
      {replay.busy && <p role="status">Replaying Kalshi series…</p>}
      {replay.error && <p role="alert" className="notice error">{replay.error}</p>}
      {completed && coverage && <section className="screen-stack" aria-label="Series replay results">
        <h3>{replayVersionLabel(completed.run.revision.number)}{completed.run.original && " vs original"} · Kalshi series</h3>
        {replay.outdated && <p role="status">These series results are out of date. Run the current setup to update them.</p>}
        <div>
          <p><strong>{coverage.count}</strong>{coverage.partial && " · Partial coverage"}</p>
          <p>Requested market closes · {coverage.requested}</p>
          <p>{coverage.actual ? `Actual quote range · ${coverage.actual}` : "No usable settled market history was available."}</p>
          {coverage.missingCandles > 0 && <p>Markets with incomplete candle coverage · {coverage.missingCandles}</p>}
        </div>
        {completed.result.markets.length > 0 && <div className="series-replay-metrics">
          {(completed.run.original ? ["edited", "original"] as const : ["edited"] as const).map((side) => {
            const metrics = seriesReplayMetrics(completed.result.markets, side);
            return <div key={side}>
              <h4>{side === "original" ? "Original" : replayVersionLabel(completed.run.revision.number)}</h4>
              <p>Simulated net P&amp;L {formatMoney(metrics.netPnl, true)} · {metrics.fills} fills</p>
              <p>Worst per-market drawdown {formatMoney(metrics.drawdown)}</p>
            </div>;
          })}
        </div>}
        {completed.run.original && <details>
          <summary>Strategy changes</summary>
          {replay.changes.length ? <dl className="changes">{replay.changes.map(({ label, before, after }) => <div key={label}>
            <dt>{label}</dt><dd>{before || "—"} → {after || "—"}</dd>
          </div>)}</dl> : <p>No strategy changes.</p>}
        </details>}
        {completed.result.markets.length > 0 && <details>
          <summary>Replayed markets</summary>
          <ul>{completed.result.markets.map(({ ticker, quotes, candles, expectedCandles, edited, original }) => <li key={ticker}>
            <strong>{ticker}</strong> · {candles}/{expectedCandles} candles · {seriesReplayRange(quotes.from, quotes.to)}
            <p>{replayVersionLabel(completed.run.revision.number)} {formatMoney(edited.netPnl, true)}
              {original && ` · Original ${formatMoney(original.netPnl, true)}`}</p>
          </li>)}</ul>
        </details>}
        {completed.result.skipped.length > 0 && <details open>
          <summary>Skipped markets ({completed.result.skipped.length})</summary>
          <ul>{completed.result.skipped.map(({ ticker, reason }) => <li key={ticker}>{ticker} · {reason}</li>)}</ul>
        </details>}
        <details>
          <summary>Simulation assumptions</summary>
          {coverage.assumptions.map((text) => <p key={text}>{text}</p>)}
        </details>
      </section>}
    </div>
  </details>;
}
