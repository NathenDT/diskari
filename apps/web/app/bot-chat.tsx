"use client";

import { agentAccess, betaMarket, betaMarketLabel, betaPromptExample, betaStrategyExample, examples, feedCommentBodyMax, kalshiChatExamples, sameKalshiTarget } from "@diskari/core";
import { feedSuggestionError, feedSuggestionMissing, feedSuggestionPrompt, feedSuggestionRevision, replayVersionLabel, useBotChatReplay, useFeedSuggestion, type ChatMessage, type FeedSuggestionLink } from "@diskari/workspace";
import { ArrowLeft, ArrowRight, ArrowUp, Check, Mic, Play, SlidersHorizontal, Square, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RuleEditor, StrategyPreview } from "./builder";
import { BotReplay } from "./bot-replay";
import { useDiskariWorkspace } from "./diskari";
import { KalshiMarket } from "./kalshi-market";
import { ReplayScreen } from "./replay-screen";
import { appendTranscript, useVoiceInput } from "./voice-input";
import { createClient } from "../utils/supabase/client";

function Composer({
  value, waiting, placeholder, fallback = "", label = "Describe your strategy", sendLabel = "Send", rows = 2, onChange, onSend,
}: {
  value: string;
  waiting: boolean;
  placeholder?: string;
  fallback?: string;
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
  const message = value.trim() ? value : fallback;
  return <form className={label === "Your answer" ? "bot-chat-answer" : "bot-chat-form"} onSubmit={(event) => { event.preventDefault(); onSend(message); }}>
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
      placeholder={fallback || placeholder}
      disabled={waiting}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onSend(message);
        }
      }}
    />}
    <div className="bot-chat-actions">
      {voice.supported && <button className="icon-button bot-chat-mic" type="button" aria-pressed={voice.listening}
        aria-label={micLabel} disabled={waiting || voice.transcribing || voice.requesting} onClick={() => void voice.toggle()}>
        {voice.listening ? <Square size={14} /> : <Mic size={16} />}
      </button>}
      <button className="primary-button bot-chat-send" type="submit" aria-label={sendLabel} disabled={waiting || !message}>
        <ArrowUp size={16} />
      </button>
    </div>
    {status && <p className={`bot-chat-voice${voice.error ? " error" : ""}`} role={voice.error ? "alert" : "status"}>{status}</p>}
  </form>;
}

export function BotChat({ intent, toolbar, paper, hosting, suggestion }: {
  intent: "create" | "save"; toolbar?: ReactNode; paper?: ReactNode; hosting?: ReactNode; suggestion?: FeedSuggestionLink;
}) {
  const { model, createBot, save, chatReplays, chatSession, beta, betaPaper, plan, fork, imports, addImport } = useDiskariWorkspace();
  const { subject, target } = model;
  const botId = subject?.id;
  const feedClient = useMemo(() => suggestion ? createClient() : null, [suggestion]);
  const { attachment, edit, remove } = useFeedSuggestion(feedClient, botId, suggestion);
  const feedback = attachment.status === "ready" ? attachment.feedback : undefined;
  const feedbackText = feedback?.text.trim();
  const onSave = intent === "create" ? createBot : save;
  const creating = intent === "create";
  const tabs = ["Chat", "Strategy", "Replay", "Paper"] as const;
  type Tab = typeof tabs[number];
  const [tab, setTab] = useState<Tab>(subject?.source && !suggestion ? "Strategy" : "Chat");
  const [replayOpened, setReplayOpened] = useState(false);
  const [sampleRound, setSampleRound] = useState<number>();
  const round = betaPaper.view?.round;
  useEffect(() => {
    if (beta && replayOpened && round !== undefined) setSampleRound((current) => current ?? round - 1);
  }, [beta, replayOpened, round]);
  const [paperOpened, setPaperOpened] = useState(false);
  const syntheticMarket = useMemo(() => sampleRound === undefined ? undefined : betaMarket(sampleRound), [sampleRound]);

  function openTab(next: Tab) {
    setTab(next);
    if (next === "Replay") setReplayOpened(true);
    if (next === "Paper") setPaperOpened(true);
    document.getElementById(`bot-tab-${next}`)?.focus();
  }

  const onReplay = creating ? createBot : () => openTab("Replay");
  const heading = intent === "create" ? "What should this bot do?" : "How should this strategy change?";
  const placeholder = beta ? "Describe when to buy and sell in the synthetic market." : intent === "create"
    ? "Describe the event and how the bot should trade."
    : "Describe the change. Diskari will match the Kalshi market.";
  const messages: ChatMessage[] = subject?.messages ?? [];
  const turn = botId ? chatSession.turns[botId] : undefined;
  const pending = !!turn && !turn.proposal;
  const proposal = turn?.proposal;
  const stale = proposal ? model.isProposalStale(proposal) : false;
  const [draft, setDraft] = useState("");
  const [answer, setAnswer] = useState("");
  const [strategyOpen, setStrategyOpen] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  const strategyTrigger = useRef<HTMLButtonElement>(null);
  const strategyBack = useRef<HTMLButtonElement>(null);
  const { canRun, targetPicker, ticker, setTicker, targetError, checkingTarget, runCurrent, closePicker, connectAndReplay, review } =
    useBotChatReplay(model, chatSession, chatReplays, { beta, marketUrl: "/api/kalshi/markets" });
  const waiting = checkingTarget || pending || attachment.status === "loading";
  const started = messages.length > 0;
  const openQuestion = messages.findIndex((message, index) => message.role === "assistant" && message.kind === "question"
    && !messages.slice(index + 1).some((later) => later.role === "user"));
  const lastTurn = messages.at(-1);
  const lastReplayStatus = botId && lastTurn ? chatReplays.result(botId, lastTurn.id)?.status : undefined;
  const canSave = intent === "save" && !waiting && model.dirty && model.validation.success;

  useEffect(() => {
    const node = threadRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, pending, lastReplayStatus, tab]);

  useEffect(() => {
    if (strategyOpen) strategyBack.current?.focus();
  }, [strategyOpen]);

  function returnToChat() {
    setStrategyOpen(false);
    requestAnimationFrame(() => strategyTrigger.current?.focus());
  }

  function send(text: string) {
    if (!text.trim() || waiting) return;
    setDraft("");
    setAnswer("");
    void chatSession.send(text, intent === "create", feedbackText);
  }

  const currentVersion = replayVersionLabel(model.dirty ? 0 : model.latest?.number ?? 0);
  const lastReplay = messages.slice().reverse().find((message) => message.role === "assistant" &&
    (message.kind === "replay" || (message.kind === "proposal" && message.replay)));
  const example = beta ? betaStrategyExample : examples[1];
  const targetForm = targetPicker && !target && <form className="panel bot-chat-target-picker" onSubmit={(event) => { event.preventDefault(); void connectAndReplay(); }}>
    <label className="field-label">Kalshi market or series ticker
      <input value={ticker} onChange={(event) => setTicker(event.target.value)} maxLength={80}
        placeholder="e.g. KXBTC15M" autoCapitalize="characters" spellCheck={false} autoFocus disabled={checkingTarget} />
    </label>
    {targetError && <p className="notice error" role="alert">{targetError}</p>}
    <div className="button-row">
      <button type="button" className="secondary-button" disabled={checkingTarget} onClick={closePicker}>Cancel</button>
      <button type="submit" className="primary-button" disabled={!ticker.trim() || !canRun}>{checkingTarget ? "Verifying ticker…" : "Link and replay"}</button>
    </div>
  </form>;
  return <div className={creating ? `bot-chat-layout${strategyOpen ? " strategy-open" : ""}` : "bot-workspace"}>
    {!creating && <header className="bot-workspace-header">
      <div className="bot-chat-toolbar">
        <h1 className="bot-chat-name">{subject?.draft.name.trim() || "Untitled strategy"}</h1>
        {hosting}
        {toolbar}
      </div>
      <div className="bot-workspace-tabs" role="tablist" aria-label="Bot workspace">
        {tabs.map((item, index) => <button key={item} type="button" role="tab" id={`bot-tab-${item}`}
          aria-controls={`bot-panel-${item}`} aria-selected={tab === item} tabIndex={tab === item ? 0 : -1}
          onClick={() => openTab(item)} onKeyDown={(event) => {
            const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
              : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
              : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
            if (next < 0) return;
            event.preventDefault();
            openTab(tabs[next]);
          }}>{item}</button>)}
      </div>
      {!beta && !target && subject?.source && !targetPicker && (tab === "Chat" || tab === "Strategy") &&
        <p className="bot-chat-target text-muted">Choose a Kalshi market or series for linked replays and paper trading.</p>}
    </header>}
    <div className={creating ? "bot-create-chat" : "bot-workspace-panel bot-chat-panel"} hidden={!creating && tab !== "Chat"}
      role={creating ? undefined : "tabpanel"} id="bot-panel-Chat" aria-labelledby={creating ? undefined : "bot-tab-Chat"}>
      {(creating || tab === "Chat") && <section className={`bot-chat${started ? " has-thread" : " is-empty"}`} aria-label="Strategy chat" aria-busy={waiting}>
        <div className="bot-chat-toolbar">
          {creating ? <p className="bot-chat-name">New bot</p> : <p className="text-muted bot-chat-name">Current rules · {currentVersion}</p>}
          {!beta && <button type="button" className="secondary-button" disabled={!canRun || (targetPicker && !target)}
            aria-expanded={target ? undefined : targetPicker} onClick={runCurrent}><Play size={16} aria-hidden="true" /> Run replay</button>}
          {creating && <button ref={strategyTrigger} type="button" className="secondary-button bot-chat-strategy" aria-expanded={strategyOpen}
            aria-controls="bot-strategy" onClick={strategyOpen ? returnToChat : () => setStrategyOpen(true)}><SlidersHorizontal size={16} aria-hidden="true" /> Strategy</button>}
        </div>
        {beta && intent === "create" && <p className="bot-chat-target text-muted">Paper trading · {betaMarketLabel}</p>}
        {target?.kind === "series" && <KalshiMarket key={target.ticker} series={target.ticker} compact />}
        {target?.kind === "market" && <p className="bot-chat-target text-muted">{target.title} · {target.ticker}</p>}
        {model.feedback && <div className="bot-chat-feedback">
          <p><strong>Feedback from @{model.feedback.author}</strong>{model.feedback.text}</p>
          <button type="button" className="icon-button" aria-label="Remove feedback" onClick={() => model.setFeedback(null)}><X size={16} /></button>
        </div>}
        {!started && <h1 className="bot-chat-heading">{heading}</h1>}
        {targetForm}
        {attachment.status === "loading" && <p className="text-muted" role="status">Loading the feed reply…</p>}
        {attachment.status === "missing" && <p className="notice" role="status">{feedSuggestionMissing}</p>}
        {attachment.status === "error" && <p className="notice error" role="alert">{feedSuggestionError}</p>}
        {feedback && <div className="bot-chat-feedback">
          <label className="field-label">Feedback from @{feedback.author}
            <textarea aria-label="Suggestion context" rows={3} maxLength={feedCommentBodyMax}
              value={feedback.text} disabled={waiting} onChange={(event) => edit(event.target.value)} />
            <span>{feedSuggestionRevision(feedback.revision, model.latest?.number, model.dirty)}</span>
          </label>
          <button type="button" className="icon-button" aria-label="Remove suggestion" disabled={waiting} onClick={remove}><X size={16} /></button>
        </div>}
        {(openQuestion < 0 || feedback) && <Composer value={draft} waiting={waiting} placeholder={placeholder}
          fallback={feedbackText ? feedSuggestionPrompt : undefined} onChange={setDraft} onSend={send} />}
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
              version={message.kind === "replay" ? message.revision : 0}
              onOpenReplay={creating ? undefined : onReplay}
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
                  <button type="button" className="secondary-button" onClick={() => review(message.id, "dismissed")}>Dismiss</button>
                  <button type="button" className="primary-button" disabled={stale || !canApply || checkingTarget} onClick={() => review(message.id, "applied")}>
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
        {creating && !started && <button className="secondary-button" type="button" onClick={() => fork(example)}>Use the {example.strategy.name} example</button>}
        {!started && !feedback && <div className="bot-chat-examples" aria-label="Strategy examples">
          {(beta ? [betaPromptExample] : kalshiChatExamples(Boolean(target))).map((example) => <button key={example.label} type="button" className="bot-chat-example" onClick={() => send(example.text)} disabled={waiting}>
            <span>{example.label}<ArrowRight size={16} aria-hidden="true" /></span>
            {example.description}
          </button>)}
        </div>}
      </section>}
    </div>
    <div className={creating ? "bot-chat-side" : "bot-workspace-panel bot-workspace-rules"} id={creating ? "bot-strategy" : "bot-panel-Strategy"}
      role={creating ? undefined : "tabpanel"} aria-labelledby={creating ? undefined : "bot-tab-Strategy"}
      hidden={!creating && tab !== "Strategy"} onKeyDown={(event) => {
        if (strategyOpen && event.key === "Escape") returnToChat();
      }}>
      {creating && <div className="bot-chat-side-bar">
        <button ref={strategyBack} type="button" className="secondary-button" onClick={returnToChat}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to chat
        </button>
      </div>}
      {(creating || tab === "Strategy") && <>
        <RuleEditor model={model} onSave={onSave} intent={intent} beta={beta} agentAllowed={agentAccess(plan)} />
        {!beta && <StrategyPreview model={model} onReplay={onReplay} intent={intent} />}
      </>}
    </div>
    {!creating && <div className="bot-workspace-panel screen-stack" role="tabpanel" id="bot-panel-Replay"
      aria-labelledby="bot-tab-Replay" hidden={tab !== "Replay"}>
      {replayOpened && <>
        {!beta && <section className="panel screen-stack" aria-label="Linked Kalshi replay">
          <div className="panel-heading"><div><h2>Linked Kalshi market</h2>
            <p>{currentVersion} · {target ? `${target.title} · ${target.ticker}` : "Choose a market or use the quote history below."}</p></div>
          </div>
          <div className="button-row"><button className="secondary-button" type="button" onClick={runCurrent}
            disabled={!canRun || (targetPicker && !target)}>{target ? "Replay linked market" : "Link Kalshi market"}</button></div>
          {tab === "Replay" && targetForm}
          {botId && lastReplay?.role === "assistant" && <BotReplay
            version={lastReplay.kind === "replay" ? lastReplay.revision : 0}
            state={chatReplays.result(botId, lastReplay.id)}
            retry={(input) => { void chatReplays.run(botId, lastReplay.id, input); }} />}
        </section>}
        {(!beta || syntheticMarket) ? <ReplayScreen model={model} imports={imports} addImport={addImport}
          editBot={() => openTab("Strategy")} scoped syntheticMarket={syntheticMarket} />
          : <section className="panel screen-stack">
            <p role={betaPaper.error ? "alert" : "status"}>{betaPaper.error || "Syncing the market clock…"}</p>
            {betaPaper.error && <button className="secondary-button" type="button" onClick={betaPaper.refreshNow}>Retry market clock</button>}
          </section>}
      </>}
    </div>}
    {!creating && <div className="bot-workspace-panel" role="tabpanel" id="bot-panel-Paper"
      aria-labelledby="bot-tab-Paper" hidden={tab !== "Paper"}>
      {paperOpened && paper}
    </div>}
  </div>;
}
