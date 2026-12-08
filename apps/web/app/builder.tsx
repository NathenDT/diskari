"use client";

import {
  ArrowDownRight, BarChart3, Check, ChevronDown, CircleHelp, Clock3, Crosshair,
  GitFork, ListChecks, MessageSquare, Play, Plus, Save, SlidersHorizontal, Trash2, X,
} from "lucide-react";
import {
  conditionLabel, formatMoney, markets, maxConditions, operatorLabels, operators, promptExamples,
  runReplay, sideLabel, signalInfo, signals, strategyChanges, type DraftGroup, type RuleField,
} from "@diskari/core";
import { defaultRange, type WorkspaceModel } from "@diskari/workspace";
import { useMemo } from "react";
import { EquityChart } from "./chart";

export function Assistant({ model }: { model: WorkspaceModel }) {
  const { proposal, feedback, busy, prompt, setPrompt, aiError } = model;
  const result = proposal?.result;
  const changes = result?.type === "proposal" && proposal ? strategyChanges(proposal.base, result.strategy) : [];
  return (
    <section className="panel assistant-panel" aria-labelledby="assistant-title" id="assistant">
      <div className="panel-heading">
        <span className="feature-icon"><MessageSquare size={16} aria-hidden="true" /></span>
        <div>
          <h2 id="assistant-title">Strategy assistant</h2>
          <p>Turn an idea into editable trading rules</p>
        </div>
        <span className="provider-label">OpenAI</span>
      </div>
      {feedback && <div className="feedback-inset"><div><strong>Feedback from @{feedback.author}</strong><p>{feedback.text}</p></div>
        <button type="button" className="icon-button" aria-label="Remove feedback" onClick={() => model.setFeedback(null)}><X size={17} /></button></div>}
      <form onSubmit={(event) => { event.preventDefault(); void model.generate(); }}>
        <label className="field-label" htmlFor="strategy-prompt">Describe your strategy</label>
        <div className="prompt-box">
          <textarea id="strategy-prompt" maxLength={2000} value={prompt} onChange={(event) => setPrompt(event.target.value)}
            placeholder="For example, buy YES in the last hour if the price rises at least 3¢ in five minutes. Exit at 85¢." />
          <span aria-hidden="true">{prompt.length} / 2,000</span>
        </div>
        <div className="starter-prompts">
          <span>Try a prompt</span>
          {promptExamples.map((example) => <button key={example.label} type="button" className="prompt-chip"
            onClick={() => setPrompt(example.text)}>{example.label}</button>)}
        </div>
        <div className="assistant-footer">
          <span><CircleHelp size={15} /> Review every change before applying</span>
          <button className="primary-button" type="submit" disabled={busy || !model.ready}>
            <ListChecks size={16} aria-hidden="true" /> {busy ? "Generating…" : feedback ? "Propose revision" : "Generate strategy"}
          </button>
        </div>
      </form>
      {aiError && <p className="notice error" role="alert">{aiError}</p>}
      {result?.type === "clarification" && <div className="notice" role="status"><strong>One detail to clarify</strong><p>{result.question}</p></div>}
      {result?.type === "proposal" && (
        <div className="proposal-result" aria-live="polite">
          <h3>Review proposal</h3><p>{result.explanation}</p>
          {changes.length > 0 ? <dl className="changes">
            {changes.map((change) => <div key={change.label}><dt>{change.label}</dt>
              <dd><span>{change.before || "Empty"}</span><span>{change.after || "Empty"}</span></dd></div>)}
          </dl> : <p>The proposed rules match your draft.</p>}
          {model.stale && <p className="notice error">The draft changed after this request. Generate a fresh proposal to apply it.</p>}
          <div className="button-row">
            <button className="secondary-button" onClick={() => model.setProposal(null)}>Dismiss</button>
            <button className="primary-button" disabled={model.stale || !changes.length} onClick={model.apply}><Check size={16} /> Apply to draft</button>
          </div>
        </div>
      )}
    </section>
  );
}

function RulesGroup({ field, group, model }: { field: RuleField; group: DraftGroup | null; model: WorkspaceModel }) {
  const isEntry = field === "entry";
  const title = isEntry ? "Entry rules" : "Exit rules";
  function setGroup(update: (previous: DraftGroup) => DraftGroup) {
    model.updateDraft((draft) => {
      const previous = draft[field];
      return previous ? { ...draft, [field]: update(previous) } : draft;
    });
  }

  return <fieldset className="rule-group">
    <legend><span className={isEntry ? "entry-icon" : "exit-icon"}>{isEntry ? <Crosshair size={16} /> : <ArrowDownRight size={17} />}</span>{title}</legend>
    {group ? <>
      <div className="rule-group-top">
        <label className="text-muted">Match <select value={group.match} aria-label={`${title} match mode`}
          onChange={(event) => setGroup((previous) => ({ ...previous, match: event.target.value as DraftGroup["match"] }))}>
          <option value="all">All conditions</option><option value="any">Any condition</option>
        </select></label>
        {!isEntry && <button className="text-button" type="button" onClick={() => model.updateDraft((draft) => ({ ...draft, exit: null }))}>Hold to settlement</button>}
      </div>
      {group.conditions.map((condition, index) => {
        const error = model.validation.success ? undefined : model.validation.error.issues.find((issue) => issue.path.join(".") === `${field}.conditions.${index}.value`);
        function update(patch: Partial<DraftGroup["conditions"][number]>) {
          setGroup((previous) => ({ ...previous, conditions: previous.conditions.map((item, position) => position === index ? { ...item, ...patch } : item) }));
        }
        return <div className="condition-wrap" key={index}>
          <div className="condition-row">
            <div className="select-wrap"><select aria-label={`${title} condition ${index + 1} signal`} value={condition.signal}
              onChange={(event) => update({ signal: event.target.value as typeof condition.signal })}>
              {signals.map((signal) => <option key={signal} value={signal}>{signalInfo[signal].label}</option>)}
            </select><ChevronDown size={14} /></div>
            <div className="select-wrap"><select aria-label={`${title} condition ${index + 1} operator`} value={condition.operator}
              onChange={(event) => update({ operator: event.target.value as typeof condition.operator })}>
              {operators.map((operator) => <option key={operator} value={operator} aria-label={{ lte: "At most", gte: "At least", lt: "Less than", gt: "Greater than" }[operator]}>{operatorLabels[operator]}</option>)}
            </select><ChevronDown size={13} /></div>
            <div className="input-with-unit"><input aria-label={`${title} condition ${index + 1} threshold`} inputMode="decimal" value={condition.value}
              aria-invalid={Boolean(error)} onChange={(event) => update({ value: event.target.value })} /><span>{signalInfo[condition.signal].unit}</span></div>
            <button type="button" className="icon-button remove-rule" aria-label={`Remove ${field} condition ${index + 1}`}
              disabled={group.conditions.length === 1}
              onClick={() => setGroup((previous) => ({ ...previous, conditions: previous.conditions.filter((_, position) => index !== position) }))}>
              <Trash2 size={15} />
            </button>
          </div>
          {error && <span className="field-error">{error.message}</span>}
        </div>;
      })}
      <button className="text-button add-condition" type="button" disabled={group.conditions.length >= maxConditions}
        onClick={() => setGroup((previous) => ({ ...previous, conditions: [...previous.conditions, { signal: "midpoint", operator: "gte", value: "50" }] }))}>
        <Plus size={16} /> Add condition
      </button>
    </> : <div className="rule-group-top"><p className="text-muted">Hold open positions to settlement.</p>
      <button className="text-button" type="button" onClick={() => model.updateDraft((draft) => ({
        ...draft, exit: { match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: "80" }] },
      }))}><Plus size={16} /> Add exit rules</button></div>}
  </fieldset>;
}

export function RuleEditor({ model, onSave, intent = "save", beta = false, agentAllowed = false }: {
  model: WorkspaceModel; onSave: () => void; intent?: "create" | "save"; beta?: boolean; agentAllowed?: boolean;
}) {
  if (!model.subject) return null;
  const { draft, source } = model.subject;
  const error = (field: keyof typeof draft) => model.validation.success ? undefined : model.validation.error.issues.find((issue) => issue.path[0] === field)?.message;
  const issueAt = (path: string) => model.validation.success ? undefined : model.validation.error.issues.find((issue) => issue.path.join(".") === path)?.message;
  return <section className="panel rules-panel" aria-labelledby="rules-title">
    <div className="panel-heading">
      <span className="feature-icon"><SlidersHorizontal size={16} aria-hidden="true" /></span>
      <div><h2 id="rules-title">Strategy rules</h2><p>Edit entries, exits, and position limits</p></div>
      <span className={`revision-tag ${model.dirty ? "unsaved" : ""}`}>{model.dirty ? "Draft" : `Version ${model.latest?.number}`}</span>
    </div>
    {source && <p className="source-line"><GitFork size={15} /> Forked from {source.name} by @{source.creator}</p>}
    <div className="editor-basics">
      <label className="field-label">Strategy name<input value={draft.name} aria-invalid={Boolean(error("name"))}
        maxLength={60} onChange={(event) => model.updateDraft((current) => ({ ...current, name: event.target.value }))} />
        {error("name") && <span className="field-error">{error("name")}</span>}
      </label>
      {!draft.agent && <fieldset className="side-picker"><legend className="field-label">Contract side</legend>
        <div className="segmented">
          {(["yes", "no", "higher"] as const).map((side) => <button key={side} type="button" aria-pressed={draft.side === side}
            onClick={() => model.updateDraft((current) => ({ ...current, side }))}>{side.toUpperCase()}</button>)}
        </div>
      </fieldset>}
      <label className="field-label wide">Description<input value={draft.description} maxLength={280}
        placeholder="What is this strategy designed to do?" onChange={(event) => model.updateDraft((current) => ({ ...current, description: event.target.value }))} /></label>
    </div>
    {!beta && agentAllowed && <fieldset className="rule-group">
      <legend>Decision</legend>
      <div className="segmented">
        <button type="button" aria-pressed={!draft.agent} onClick={() => model.updateDraft((current) => current.agent ? { ...current, agent: null } : current)}>Price rules</button>
        <button type="button" aria-pressed={Boolean(draft.agent)} onClick={() => model.updateDraft((current) => current.agent ? current : {
          ...current, side: "higher", agent: { brief: current.description.trim().slice(0, 400), minEdgeCents: "8" },
        })}>Use agent</button>
      </div>
      {draft.agent && <div className="agent-fields">
        <label className="field-label">What the agent should weigh
          <textarea className="agent-brief" maxLength={400} value={draft.agent.brief} aria-invalid={Boolean(issueAt("agent.brief"))}
            onChange={(event) => model.updateDraft((current) => current.agent ? { ...current, agent: { ...current.agent, brief: event.target.value } } : current)} />
          {issueAt("agent.brief") && <span className="field-error">{issueAt("agent.brief")}</span>}
        </label>
        <label className="field-label">Minimum edge
          <span className="input-with-unit"><input inputMode="numeric" value={draft.agent.minEdgeCents} aria-invalid={Boolean(issueAt("agent.minEdgeCents"))}
            onChange={(event) => model.updateDraft((current) => current.agent ? { ...current, agent: { ...current.agent, minEdgeCents: event.target.value } } : current)} /><span>¢</span></span>
          {issueAt("agent.minEdgeCents") && <span className="field-error">{issueAt("agent.minEdgeCents")}</span>}
        </label>
        <p className="text-muted">The agent reads the contract title, the market rules, and this brief, then estimates the chance of YES. It chooses YES or NO and buys when that estimate is at least this many cents away from the quote. It does not search the web. With no exit rules, an open position is held to settlement. With exit rules, the agent can close it when the estimate no longer clears the edge. Replay still uses the price rules.</p>
      </div>}
    </fieldset>}
    {!beta && !agentAllowed && draft.agent && <fieldset className="rule-group">
      <legend>Decision</legend>
      <p className="text-muted">The agent is included with the 10-bot plan. This account uses price rules.</p>
      <button type="button" className="secondary-button" onClick={() => model.updateDraft((current) => ({ ...current, agent: null }))}>Use price rules</button>
    </fieldset>}
    <RulesGroup field="entry" group={draft.entry} model={model} />
    <RulesGroup field="exit" group={draft.exit} model={model} />
    <div className="position-fields">
      {([
        ["contracts", "Contracts / entry", ""], ["maxEntryCostCents", "Max entry cost", "¢"], ["cooldownMinutes", "Re-entry cooldown", "min"],
      ] as const).map(([name, title, unit]) => <label className="field-label" key={name}>{title}
        <span className="input-with-unit"><input inputMode="numeric" value={draft[name]} aria-invalid={Boolean(error(name))}
          onChange={(event) => model.updateDraft((current) => ({ ...current, [name]: event.target.value }))} />{unit && <span>{unit}</span>}</span>
        {error(name) && <span className="field-error">{error(name)}</span>}
      </label>)}
    </div>
    <div className="editor-footer">
      <span><Clock3 size={15} /> {intent === "create" ? "Create the bot to save version 1." : model.latest ? `Latest revision · Version ${model.latest.number}` : beta ? "Save a revision to run it in a paper round" : "Save a revision to use it in Replay"}</span>
      <button className="secondary-button" disabled={!model.ready || !model.dirty || !model.validation.success} onClick={onSave}>
        {intent === "create" ? <><Plus size={16} /> Create bot</> : <><Save size={16} /> Save revision</>}
      </button>
    </div>
  </section>;
}

export function StrategyPreview({ model, onReplay, intent = "save" }: { model: WorkspaceModel; onReplay: () => void; intent?: "create" | "save" }) {
  const draft = model.subject?.draft;
  const market = markets.find((item) => item.id === model.subject?.suggestedMarketId) ?? markets[0];
  const sample = useMemo(() => model.validation.success && draft
    ? runReplay(model.validation.data, market, defaultRange(market)) : null, [draft, market, model.validation]);
  if (!draft) return null;
  return <aside className="preview-panel" aria-labelledby="preview-heading">
    <div className="preview-top"><h2 id="preview-heading">Strategy preview</h2></div>
    <div className="preview-identity"><h3>{draft.name.trim() || "Untitled strategy"}</h3>
      {draft.description && <p>{draft.description}</p>}</div>
    <div className="preview-badges"><span className={`side-tag ${draft.side}`}><span aria-hidden="true" /> {sideLabel(draft.side)}</span>
      <span className="neutral-tag">{draft.contracts || "—"} contracts / entry</span></div>
    {draft.agent && <p className="text-muted">Paper trading follows the agent. This snapshot replays the price rules.</p>}
    <div className="preview-rule-list">
      <div><h4>Entry <small>Match {draft.entry.match}</small></h4>
        <ul>{draft.entry.conditions.map((condition, index) => <li key={index}>{conditionLabel(condition)}</li>)}</ul></div>
      <div><h4>Exit {draft.exit && <small>Match {draft.exit.match}</small>}</h4>
        {draft.exit ? <ul>{draft.exit.conditions.map((condition, index) => <li key={index}>{conditionLabel(condition)}</li>)}</ul>
          : <p>Hold to settlement</p>}</div>
    </div>
    <div className="snapshot">
      <div className="snapshot-title"><BarChart3 size={16} /><h4>Replay snapshot</h4><span className="neutral-tag">Sample data</span></div>
      <p>{market.label}</p>
      {sample ? <><div className="snapshot-profit"><strong className={sample.netPnl < 0 ? "negative" : "positive"}>{formatMoney(sample.netPnl, true)}</strong><span>Simulated P&L</span></div>
        <EquityChart compact points={sample.equity} />
        <div className="snapshot-metrics">
          <div><span>Max drawdown</span><strong>{formatMoney(sample.drawdown)}</strong></div>
          <div><span>Simulated fills</span><strong>{sample.fillCount}</strong></div>
        </div></> : <p className="notice">Finish the strategy fields to preview a sample replay.</p>}
    </div>
    <button className="preview-button" disabled={!model.ready || !model.validation.success || (intent === "create" && !model.dirty)} onClick={onReplay}>
      {intent === "create" ? <><Plus size={16} /> Create bot</> : <><Play size={16} /> {model.dirty ? "Save and open replay" : "Open in replay"}</>}
    </button>
  </aside>;
}
