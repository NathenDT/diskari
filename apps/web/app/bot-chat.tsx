"use client";

import { betaMarketLabel, betaPromptExample, kalshiTarget, promptExamples, sameKalshiTarget, type KalshiTarget, type StrategySpec } from "@diskari/core";
import { localId, type ChatMessage } from "@diskari/workspace";
import { ArrowLeft, ArrowRight, ArrowUp, Check, Mic, Play, SlidersHorizontal, Square, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { RuleEditor, StrategyPreview } from "./builder";
import { BotReplay } from "./bot-replay";
import { useDiskariWorkspace } from "./diskari";
import { KalshiMarket } from "./kalshi-market";
import { appendTranscript, useVoiceInput } from "./voice-input";

function Composer({
  value, waiting, placeholder, label = "Describe your strategy", sendLabel = "Send", rows = 2, onChange, onSend,
}: {
  value: string;
  waiting: boolean;
  placeholder?: string;
  label?: string;
  sendLabel?: string;
  rows?: number;
  onChange: (value: string) => void;
  onSend: (value: string) => void;
}) {
  const latest = useRef(value);
  latest.current = value;
  const voice = useVoiceInput((transcript) => onChange(appendTranscript(latest.current, transcript)), waiting);
  const status = voice.error || (voice.transcribing ? "Transcribing…" : voice.requesting ? "Waiting for the microphone…" : "");
  const micLabel = voice.listening ? "Stop voice input" : voice.transcribing ? "Transcribing voice input" : voice.requesting ? "Waiting for microphone" : "Start voice input";
  return <form className={label === "Your answer" ? "bot-chat-answer" : "bot-chat-form"} onSubmit={(event) => { event.preventDefault(); onSend(value); }}>
    {voice.listening ? <div className="bot-chat-wave">
      <button className="icon-button bot-chat-mic" type="button" aria-label="Cancel voice input" onClick={voice.cancel}><X size={16} /></button>
      <div className="bot-chat-wave-bars" role="img" aria-label="Listening">
        {voice.levels.map((level, index) => <span key={index} style={{ height: `${Math.max(2, Math.round(level * 22))}px` }} />)}
      </div>
    </div> : <textarea
      aria-label={label}
      maxLength={2000}
      rows={rows}
      value={value}
      placeholder={placeholder}
      disabled={waiting}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onSend(value);
        }
      }}
    />}
    <div className="bot-chat-actions">
      {voice.supported && <button className="icon-button bot-chat-mic" type="button" aria-pressed={voice.listening}
        aria-label={micLabel} disabled={waiting || voice.transcribing || voice.requesting} onClick={() => void voice.toggle()}>
        {voice.listening ? <Square size={14} /> : <Mic size={16} />}
      </button>}
      <button className="primary-button bot-chat-send" type="submit" aria-label={sendLabel} disabled={waiting || !value.trim()}>
        <ArrowUp size={16} />
      </button>
    </div>
    {status && <p className={`bot-chat-voice${voice.error ? " error" : ""}`} role={voice.error ? "alert" : "status"}>{status}</p>}
  </form>;
}

export function BotChat({ intent, toolbar, paper, hosting }: { intent: "create" | "save"; toolbar?: ReactNode; paper?: ReactNode; hosting?: ReactNode }) {
  const router = useRouter();
  const { model, createBot, save, chatReplays, chatSession, beta } = useDiskariWorkspace();
  const { subject, target } = model;
  const botId = subject?.id;
  const onSave = intent === "create" ? createBot : save;
  const onReplay = intent === "create" ? createBot : () => { if (save()) router.push("/replay"); };
  const heading = intent === "create" ? "What should this bot do?" : "How should this strategy change?";
  const placeholder = beta ? "Describe when to buy and sell in the synthetic market." : intent === "create"
    ? "Describe when to buy and which Kalshi market to use."
    : "Ask for a rule change or choose a Kalshi market.";
  const messages: ChatMessage[] = subject?.messages ?? [];
  const turn = botId ? chatSession.turns[botId] : undefined;
  const pending = !!turn && !turn.proposal;
  const proposal = turn?.proposal;
  const stale = proposal ? model.isProposalStale(proposal) : false;
  const [draft, setDraft] = useState("");
  const [answer, setAnswer] = useState("");
  const [strategyOpen, setStrategyOpen] = useState(false);
  const [targetPicker, setTargetPicker] = useState(false);
  const [ticker, setTicker] = useState("");
  const [targetError, setTargetError] = useState("");
  const [checkingTarget, setCheckingTarget] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  const strategyTrigger = useRef<HTMLButtonElement>(null);
  const strategyBack = useRef<HTMLButtonElement>(null);
  const targetLookup = useRef<AbortController | null>(null);
  useEffect(() => () => targetLookup.current?.abort(), []);
  const waiting = checkingTarget || pending;
  const started = messages.length > 0;
  const openQuestion = messages.findIndex((message, index) => message.role === "assistant" && message.kind === "question"
    && !messages.slice(index + 1).some((later) => later.role === "user"));
  const lastTurn = messages.at(-1);
  const lastReplayStatus = botId && lastTurn ? chatReplays.result(botId, lastTurn.id)?.status : undefined;
  const canRun = Boolean(botId && model.validation.success && !waiting);
  const canSave = intent === "save" && !waiting && model.dirty && model.validation.success;

  useEffect(() => {
    const node = threadRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, pending, lastReplayStatus]);

  useEffect(() => {
    if (strategyOpen) strategyBack.current?.focus();
  }, [strategyOpen]);

  function returnToChat() {
    setStrategyOpen(false);
    requestAnimationFrame(() => strategyTrigger.current?.focus());
  }

  function send(text: string) {
    if (!text.trim() || waiting || targetLookup.current) return;
    setDraft("");
    setAnswer("");
    void chatSession.send(text, intent === "create");
  }

  function replayDraft(id: string, market: KalshiTarget, strategy: StrategySpec) {
    const turnId = localId();
    model.setChat((current) => [...current, { id: turnId, role: "assistant", kind: "replay", target: market }], id);
    void chatReplays.run(id, turnId, { target: market, strategy });
  }

  function runCurrent() {
    if (!botId || !model.validation.success || waiting) return;
    if (target) replayDraft(botId, target, model.validation.data);
    else setTargetPicker(true);
  }

  async function connectAndReplay() {
    if (!botId || !model.validation.success || !ticker.trim() || waiting || targetLookup.current) return;
    const strategy = model.validation.data;
    const controller = new AbortController();
    targetLookup.current = controller;
    setCheckingTarget(true);
    setTargetError("");
    try {
      const response = await fetch(`/api/kalshi/markets?target=${encodeURIComponent(ticker.trim())}`, { signal: controller.signal });
      const body = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(body.error || "Kalshi could not verify that ticker.");
      const verified = kalshiTarget.safeParse(body.target);
      if (!verified.success) throw new Error("Diskari could not read the Kalshi target.");
      model.setKalshiTarget(verified.data);
      setTargetPicker(false);
      replayDraft(botId, verified.data, strategy);
    } catch (error) {
      if (controller.signal.aborted) return;
      setTargetError(error instanceof TypeError ? "Diskari could not reach the Kalshi market service."
        : error instanceof Error ? error.message : "Kalshi could not verify that ticker.");
    } finally {
      targetLookup.current = null;
      if (!controller.signal.aborted) setCheckingTarget(false);
    }
  }

  function apply(id: string) {
    if (targetLookup.current || !proposal || !botId) return;
    const applied = model.applyProposal(proposal);
    if (!applied) return;
    chatSession.clearTurn(botId);
    model.setChat((current) => current.map((message) => message.id === id && message.role === "assistant" && message.kind === "proposal"
      ? { ...message, status: "applied", replay: !beta && !!applied.target }
      : message));
    if (!beta && applied.target) void chatReplays.run(applied.botId, id, { target: applied.target, strategy: applied.strategy });
  }

  function dismiss(id: string) {
    if (botId) chatSession.clearTurn(botId);
    model.setChat((current) => current.map((message) => message.id === id && message.role === "assistant" && message.kind === "proposal"
      ? { ...message, status: "dismissed" }
      : message));
  }

  const paperWorkspace = intent === "save" && !beta && paper;
  return <div className={`bot-chat-layout${strategyOpen ? " strategy-open" : ""}${paperWorkspace ? " paper-workspace" : ""}`}>
    <section className={`bot-chat${started ? " has-thread" : " is-empty"}`} aria-label="Strategy chat" aria-busy={waiting}>
      <div className="bot-chat-toolbar">
        {started ? <h1 className="bot-chat-name">{subject?.draft.name.trim() || "Untitled strategy"}</h1>
          : <p className="bot-chat-name">{intent === "create" ? "New bot" : subject?.draft.name.trim() || "Untitled strategy"}</p>}
        {hosting}
        {!beta && <button type="button" className="secondary-button" disabled={!canRun || (targetPicker && !target)}
          aria-expanded={target ? undefined : targetPicker} onClick={runCurrent}><Play size={16} aria-hidden="true" /> Run replay</button>}
        {toolbar}
        <button ref={strategyTrigger} type="button" className="secondary-button bot-chat-strategy" aria-expanded={strategyOpen}
          aria-controls="bot-strategy" onClick={strategyOpen ? returnToChat : () => setStrategyOpen(true)}><SlidersHorizontal size={16} aria-hidden="true" /> Strategy</button>
      </div>
      {!paperWorkspace && paper}
      {beta && intent === "create" && <p className="bot-chat-target text-muted">Paper trading · {betaMarketLabel}</p>}
      {target?.kind === "series" && <KalshiMarket key={target.ticker} series={target.ticker} compact />}
      {target?.kind === "market" && <p className="bot-chat-target text-muted">{target.title} · {target.ticker}</p>}
      {model.feedback && <div className="bot-chat-feedback">
        <p><strong>Feedback from @{model.feedback.author}</strong>{model.feedback.text}</p>
        <button type="button" className="icon-button" aria-label="Remove feedback" onClick={() => model.setFeedback(null)}><X size={16} /></button>
      </div>}
      {!started && <h1 className="bot-chat-heading">{heading}</h1>}
      {targetPicker && !target && <form className="panel bot-chat-target-picker" onSubmit={(event) => { event.preventDefault(); void connectAndReplay(); }}>
        <label className="field-label">Kalshi market or series ticker
          <input value={ticker} onChange={(event) => setTicker(event.target.value)} maxLength={80}
            placeholder="e.g. KXBTC15M" autoCapitalize="characters" spellCheck={false} autoFocus disabled={checkingTarget} />
        </label>
        {targetError && <p className="notice error" role="alert">{targetError}</p>}
        <div className="button-row">
          <button type="button" className="secondary-button" disabled={checkingTarget} onClick={() => { setTargetPicker(false); setTargetError(""); }}>Cancel</button>
          <button type="submit" className="primary-button" disabled={!ticker.trim() || !canRun}>{checkingTarget ? "Verifying ticker…" : "Link and replay"}</button>
        </div>
      </form>}
      {openQuestion < 0 && <Composer value={draft} waiting={waiting} placeholder={placeholder} onChange={setDraft} onSend={send} />}
      {started && <div className="bot-chat-thread" ref={threadRef} role="log" aria-live="polite" aria-relevant="additions">
        {messages.map((message, index) => {
          if (message.role === "user") return <p className="bot-chat-message user" key={message.id}>{message.text}</p>;
          if (message.kind === "text") {
            return <div className={`bot-chat-message assistant${message.tone === "error" ? " error" : ""}`} key={message.id}>
              <p role={message.tone === "error" ? "alert" : undefined}>{message.text}</p>
            </div>;
          }
          if (message.kind === "question") {
            const open = index === openQuestion;
            const choices = message.options.filter((option) => option.trim()).slice(0, 4);
            return <div className="bot-chat-message assistant bot-chat-question" key={message.id}>
              <p>{message.question}</p>
              {open && choices.length >= 2 && <div className="bot-chat-options">
                {choices.map((option) => <button key={option} type="button" className="secondary-button" disabled={waiting} onClick={() => send(option)}>{option}</button>)}
              </div>}
              {open && choices.length < 2 && <Composer label="Your answer" sendLabel="Send answer" rows={3}
                value={answer} waiting={waiting} onChange={setAnswer} onSend={send} />}
            </div>;
          }
          const replay = !beta && botId && (message.kind === "replay" || message.replay) && <BotReplay
            state={chatReplays.result(botId, message.id)}
            retry={(input) => { void chatReplays.run(botId, message.id, input); }} />;
          if (message.kind === "replay") return beta ? null : <div className="bot-chat-message assistant" key={message.id}>{replay}</div>;
          const liveProposal = message.id === turn?.turnId && !!proposal;
          const targetChanged = !sameKalshiTarget(message.target, proposal?.baseTarget);
          const canApply = message.changes.length > 0 || targetChanged;
          return <div className="bot-chat-message assistant" key={message.id}>
            <p>{message.explanation}</p>
            {!beta && message.target && <p className="bot-chat-target">
              <strong>{message.target.title}</strong>{message.target.title !== message.target.ticker && ` · ${message.target.ticker}`}
            </p>}
            {!beta && message.kalshiIssue && <p className="text-muted">{message.kalshiIssue}</p>}
            {message.changes.length > 0 ? <dl className={`changes${message.full ? " full-strategy" : ""}`}>
              {message.changes.map((change) => <div key={change.label}>
                <dt>{change.label}</dt>
                <dd>{!message.full && <span>{change.before || "Empty"}</span>}<span>{change.after || "—"}</span></dd>
              </div>)}
            </dl> : <p className="text-muted">The proposed rules match your draft.</p>}
            {liveProposal && <>
              {stale && <p className="notice error">The draft changed after this request. Generate a fresh proposal to apply it.</p>}
              <div className="button-row">
                <button type="button" className="secondary-button" onClick={() => dismiss(message.id)}>Dismiss</button>
                <button type="button" className="primary-button" disabled={stale || !canApply || checkingTarget} onClick={() => apply(message.id)}>
                  <Check size={16} /> Apply to draft
                </button>
              </div>
            </>}
            {message.status === "open" && !liveProposal && <p className="text-muted">Not applied.</p>}
            {message.status === "applied" && <p className="text-muted">Added to the draft.</p>}
            {replay}
          </div>;
        })}
        {pending && <p className="bot-chat-message assistant bot-chat-pending">Drafting the strategy…</p>}
      </div>}
      {canSave && <div className="bot-chat-save">
        <button type="button" className="primary-button" onClick={() => { save(); }}>Save revision</button>
      </div>}
      {!started && <div className="bot-chat-examples" aria-label="Strategy examples">
        {(beta ? [betaPromptExample] : target ? promptExamples : [{
          label: "Bitcoin 15-minute favorites",
          description: "Buy the higher-priced side just before close.",
          text: "In Bitcoin 15-minute markets, buy five contracts on the higher side at a midpoint of 95¢ or more in the last 2.5 minutes. Hold to settlement.",
        }, ...promptExamples]).map((example) => <button key={example.label} type="button" className="bot-chat-example" onClick={() => send(example.text)} disabled={waiting}>
          <span>{example.label}<ArrowRight size={16} aria-hidden="true" /></span>
          {example.description}
        </button>)}
      </div>}
    </section>
    {paperWorkspace && <aside className="bot-chat-paper" aria-label="Bot activity">{paper}</aside>}
    <aside className="bot-chat-side" id="bot-strategy" aria-label="Strategy" onKeyDown={(event) => {
      if (strategyOpen && event.key === "Escape") returnToChat();
    }}>
      <div className="bot-chat-side-bar">
        <button ref={strategyBack} type="button" className="secondary-button" onClick={returnToChat}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to chat
        </button>
      </div>
      <RuleEditor model={model} onSave={onSave} intent={intent} beta={beta} />
      {!beta && <StrategyPreview model={model} onReplay={onReplay} intent={intent} />}
    </aside>
  </div>;
}
