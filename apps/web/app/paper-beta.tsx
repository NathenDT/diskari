"use client";

import { betaMarketLabel, betaStartingCash, formatMoney } from "@diskari/core";
import { betaCountdown, betaFillCopy, betaRoundLabel, betaTime, useBetaEnrollment, useBetaFills, type BetaRun, type useBetaPaper, type WorkspaceModel } from "@diskari/workspace";
import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import { useState } from "react";

export function BetaEnrollment({ model, betaPaper, client }: {
  model: WorkspaceModel; betaPaper: ReturnType<typeof useBetaPaper>; client: SupabaseClient | null;
}) {
  const [activityOpen, setActivityOpen] = useState(false);
  const form = useBetaEnrollment(betaPaper, model, () => setActivityOpen(true));
  const { view, current } = betaPaper;
  return <section className="panel beta-panel" aria-label="Paper trading">
    <h2>Paper trading</h2>
    <p className="text-muted">{model.latest ? `Saved version ${model.latest.number} · ` : ""}{betaMarketLabel}</p>
    {current ? <p>{current.strategy.name} · Version {current.revision_number} {current.outcome ? "finished" : "is entered"} in this round. <Link href="/replay">View round</Link></p>
      : !model.latest || model.dirty ? <p>Save a strategy revision to run it.</p>
      : betaPaper.error ? <p role="alert">{betaPaper.error}</p>
      : !view ? <p role="status">Syncing the market clock…</p>
      : !view.canJoin ? <p>The next round opens at {betaTime(view.nextOpen)}.</p>
      : !form.pending && <button className="primary-button" disabled={!form.ready} onClick={form.begin}>Run strategy</button>}
    {form.pending && <div className="beta-confirm">
      <p>Run version {form.pending.revision} in the {betaRoundLabel(form.pending.round)} round on the {betaMarketLabel.toLowerCase()} with {formatMoney(betaStartingCash)} in simulated cash?</p>
      <div className="button-row">
        <button className="primary-button" disabled={betaPaper.starting} onClick={() => void form.confirm()}>
          {betaPaper.starting ? "Starting…" : "Confirm run"}
        </button>
        <button className="secondary-button" disabled={betaPaper.starting} onClick={form.cancel}>Cancel</button>
      </div>
    </div>}
    {form.error && <p className="notice error" role="alert">{form.error}</p>}
    <button className="secondary-button" type="button" aria-expanded={activityOpen}
      onClick={() => setActivityOpen((open) => !open)}>{activityOpen ? "Hide paper activity" : "Paper activity"}</button>
    {activityOpen && <BetaHistory paper={betaPaper} client={client} botId={model.subject?.id} />}
  </section>;
}

export function PaperBetaScreen({ paper, client }: { paper: ReturnType<typeof useBetaPaper>; client: SupabaseClient | null }) {
  const { view, current } = paper;

  return <div className="beta-screen">
    <section className="panel beta-panel" aria-labelledby="beta-market-heading">
      <h2 id="beta-market-heading">{betaMarketLabel}</h2>
      {paper.error && <p className="notice error" role="alert">{paper.error}</p>}
      {view ? <>
        <p className="text-muted">{betaRoundLabel(view.round)} round · {betaCountdown(view)}</p>
        <dl className="beta-metrics">
          <div><dt>YES bid / ask</dt><dd>{formatMoney(view.yes.bid)} / {formatMoney(view.yes.ask)}</dd></div>
          <div><dt>NO bid / ask</dt><dd>{formatMoney(view.no.bid)} / {formatMoney(view.no.ask)}</dd></div>
          <div><dt>Simulated cash</dt><dd>{formatMoney(current?.cash ?? betaStartingCash)}</dd></div>
        </dl>
        {view.outcome && <p>Market settled {view.outcome.toUpperCase()}.</p>}
        {!view.canJoin && <p>The next round opens at {betaTime(view.nextOpen)}.</p>}
        {!current && view.canJoin && <div className="button-row">
          <Link className="primary-button" href="/bots/new">New bot</Link>
          <Link className="secondary-button" href="/bots">Choose a bot</Link>
        </div>}
      </> : !paper.error && <p role="status">Syncing the market clock…</p>}
    </section>
    <BetaHistory paper={paper} client={client} />
  </div>;
}

function BetaHistory({ paper, client, botId }: {
  paper: ReturnType<typeof useBetaPaper>; client: SupabaseClient | null; botId?: string;
}) {
  const [selectedId, setSelectedId] = useState("");
  const [historyError, setHistoryError] = useState("");
  const runs = botId ? paper.runs.filter((run) => run.bot_id === botId) : paper.runs;
  const selected = runs.find((run) => run.id === selectedId) ?? runs[0];

  return <section className={botId ? "screen-stack" : "panel beta-panel"} aria-label="Run history">
    {!botId && <h2>Run history</h2>}
    {runs.length > 1 && <label className="field-label">Round
      <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
        <option value="">Most recent run</option>
        {runs.map((run) => <option key={run.id} value={run.id}>{betaRoundLabel(run.round)} · Version {run.revision_number}</option>)}
      </select>
    </label>}
    {selected ? <RunDetails key={selected.id} run={selected} client={client} />
      : <p role="status">{paper.error || (paper.view ? "No runs yet." : "Loading run history…")}</p>}
    {paper.error && <button className="secondary-button" onClick={paper.refreshNow}>Retry paper activity</button>}
    {paper.more && <button className="secondary-button" disabled={paper.paging}
      onClick={() => { setHistoryError(""); void paper.loadOlder().catch(() => setHistoryError("Couldn’t load earlier runs.")); }}>
      Load earlier runs
    </button>}
    {historyError && <p className="notice error" role="alert">{historyError}</p>}
  </section>;
}

function RunDetails({ run, client }: { run: BetaRun; client: SupabaseClient | null }) {
  const { fills, error } = useBetaFills(client, run.id, Boolean(run.outcome));
  return <>
    <h3>{run.strategy.name} · Version {run.revision_number}</h3>
    <p className="text-muted">{betaRoundLabel(run.round)} round</p>
    {run.outcome ? <p>Settled {run.outcome.toUpperCase()} · Final cash {formatMoney(run.cash)} · Net P&amp;L {formatMoney(run.cash - betaStartingCash, true)}</p>
      : <p>Simulated cash {formatMoney(run.cash)} · Awaiting settlement</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {fills === null ? !error && <p role="status">Loading fills…</p>
      : fills.length === 0 ? <p>{run.outcome ? "No trades filled in this round." : "No fills yet."}</p>
      : <ul className="beta-fills">{fills.map((fill) => {
        const item = betaFillCopy(fill);
        return <li key={fill.tick}>
          <h4>{item.title}</h4>
          <p>{item.time} · {item.balance}</p>
          {item.rule && <p>{item.rule}</p>}
          {item.conditions.length > 0 && <ul>{item.conditions.map((condition, index) => <li key={index}>{condition}</li>)}</ul>}
        </li>;
      })}</ul>}
  </>;
}
