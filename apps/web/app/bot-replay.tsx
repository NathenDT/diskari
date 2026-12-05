"use client";

import { formatMoney, formatUtcInput } from "@diskari/core";
import type { ChatReplayState, ReplayInput } from "@diskari/workspace";

export function BotReplay({ state, retry }: { state?: ChatReplayState; retry: (input: ReplayInput) => void }) {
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
