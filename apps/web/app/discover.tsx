"use client";

import { Activity, Bell, CircleDot, GitFork, MessageSquare, TrendingUp } from "lucide-react";
import { centUnits, conditionLabel, examples, formatMoney, type CommunityExample } from "@diskari/core";

const icons = [Bell, TrendingUp, Activity];

export function Discover({ onFork, ready }: {
  onFork: (example: CommunityExample, comment?: CommunityExample["comments"][number]) => void;
  ready: boolean;
}) {
  return <div className="discover-grid">{examples.map((example, index) => {
    const { strategy } = example;
    const Icon = icons[index];
    return <article className="panel example-card" key={example.id}>
      <div className="panel-heading"><span className="feature-icon"><Icon size={20} /></span>
        <div><h2>{strategy.name}</h2><p>@{example.creator} · {example.category}</p></div></div>
      <p className="example-description">{strategy.description}</p>
      <span className={`side-tag ${strategy.side}`}><span /> {strategy.side.toUpperCase()} position</span>
      <h3 className="example-rules-title">Entry · Match {strategy.entry.match}</h3>
      <ul className="example-rules">{strategy.entry.conditions.map((condition, position) => (
        <li key={position}><CircleDot size={13} /> {conditionLabel(condition)}</li>
      ))}</ul>
      <details className="example-details"><summary>View exit and position limits</summary>
        {strategy.exit
          ? <div><h4 className="example-rules-title">Exit · Match {strategy.exit.match}</h4>
            <ul className="example-rules">{strategy.exit.conditions.map((condition, position) => <li key={position}>{conditionLabel(condition)}</li>)}</ul></div>
          : <p>Hold to settlement</p>}
        <p>{strategy.contracts} contracts per entry · {formatMoney(strategy.maxEntryCostCents * centUnits)} cost cap · {strategy.cooldownMinutes} min cooldown</p>
      </details>
      <button className="secondary-button example-fork" disabled={!ready} onClick={() => onFork(example)}><GitFork size={16} /> Use this bot</button>
      <div className="example-comments"><h3><MessageSquare size={16} /> Sample feedback</h3>
        {example.comments.map((comment) => <div className="example-comment" key={comment.id}>
          <strong>@{comment.author}</strong><p>{comment.text}</p>
          <button className="text-button" disabled={!ready} onClick={() => onFork(example, comment)}>Use as feedback</button>
        </div>)}</div>
    </article>;
  })}</div>;
}
