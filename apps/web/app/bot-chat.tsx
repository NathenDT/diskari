"use client";

import { promptExamples, strategyChanges } from "@diskari/core";
import type { ChatMessage, WorkspaceModel } from "@diskari/workspace";
import { ArrowUp, Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { RuleEditor, StrategyPreview } from "./builder";
import { useDiskariWorkspace } from "./diskari";

type Change = ReturnType<typeof strategyChanges>[number];
type ProposalSnapshot = WorkspaceModel["proposal"];

type UserMessage = { id: string; role: "user"; text: string };
type TextMessage = { id: string; role: "assistant"; kind: "text"; text: string; tone?: "error" };
type QuestionMessage = { id: string; role: "assistant"; kind: "question"; question: string; options: string[] };
type ProposalMessage = {
  id: string;
  role: "assistant";
  kind: "proposal";
  explanation: string;
  changes: Change[];
  status: "open" | "applied" | "dismissed" | "superseded";
};
type PendingMessage = {
  id: string;
  role: "assistant";
  kind: "pending";
  baselineProposal: ProposalSnapshot;
  baselineError: string;
};
type ThreadMessage = UserMessage | TextMessage | QuestionMessage | ProposalMessage | PendingMessage;

function storedMessages(messages: ChatMessage[] | undefined): ThreadMessage[] {
  return messages ?? [];
}

function persistable(messages: ThreadMessage[]) {
  const stored: ChatMessage[] = [];
  for (const message of messages) {
    if (message.role === "user") stored.push({ id: message.id, role: "user", text: message.text });
    else if (message.kind === "text") stored.push({
      id: message.id, role: "assistant", kind: "text", text: message.text,
      ...(message.tone === "error" ? { tone: "error" as const } : {}),
    });
    else if (message.kind === "question") stored.push({
      id: message.id, role: "assistant", kind: "question", question: message.question, options: message.options,
    });
    else if (message.kind === "proposal") stored.push({
      id: message.id, role: "assistant", kind: "proposal",
      explanation: message.explanation, changes: message.changes, status: message.status,
    });
  }
  return stored;
}

function messageId() {
  return crypto.randomUUID();
}

function promptFor(history: ThreadMessage[], next: string) {
  const lines = history.flatMap((message) => {
    if (message.role === "user") return [`User: ${message.text}`];
    if (message.role === "assistant" && message.kind === "question") return [`Assistant: ${message.question}`];
    if (message.role === "assistant" && message.kind === "proposal") return [`Assistant: ${message.explanation}`];
    return [];
  });
  lines.push(`User: ${next}`);
  const text = lines.join("\n");
  return text.length > 2000 ? text.slice(text.length - 2000) : text;
}

function Composer({
  value, waiting, placeholder, onChange, onSend,
}: {
  value: string;
  waiting: boolean;
  placeholder: string;
  onChange: (value: string) => void;
  onSend: (value: string) => void;
}) {
  return <form className="bot-chat-form" onSubmit={(event) => { event.preventDefault(); onSend(value); }}>
    <textarea
      aria-label="Describe your strategy"
      maxLength={2000}
      rows={2}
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
    />
    <button className="primary-button bot-chat-send" type="submit" aria-label="Send" disabled={waiting || !value.trim()}>
      <ArrowUp size={16} />
    </button>
  </form>;
}

export function BotChat({ intent, toolbar }: { intent: "create" | "save"; toolbar?: ReactNode }) {
  const router = useRouter();
  const { model, createBot, save } = useDiskariWorkspace();
  const onSave = intent === "create" ? createBot : save;
  const onReplay = intent === "create" ? createBot : () => { if (save()) router.push("/replay"); };
  const heading = intent === "create" ? "What should this bot do?" : "How should this strategy change?";
  const placeholder = intent === "create"
    ? "Buy YES in the last hour if the price rises at least 3¢ in five minutes. Exit at 85¢."
    : "Switch the side to NO, tighten the entry, or add a volume filter.";
  const [messages, setMessages] = useState<ThreadMessage[]>(() => storedMessages(model.subject?.messages));
  const setChatRef = useRef(model.setChat);
  setChatRef.current = model.setChat;
  const [draft, setDraft] = useState("");
  const [answer, setAnswer] = useState("");
  const [strategyOpen, setStrategyOpen] = useState(false);
  const [dispatch, setDispatch] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const wasBusy = useRef(false);
  const settled = useRef<string | null>(null);
  const generateRef = useRef(model.generate);
  const setPromptRef = useRef(model.setPrompt);
  generateRef.current = model.generate;
  setPromptRef.current = model.setPrompt;
  const waiting = model.busy || messages.some((message) => message.role === "assistant" && message.kind === "pending");
  const started = messages.length > 0;
  const openQuestion = messages.findIndex((message, index) => message.role === "assistant" && message.kind === "question"
    && !messages.slice(index + 1).some((later) => later.role === "user"));
  const liveProposalId = model.proposal
    ? [...messages].reverse().find((message) => message.role === "assistant" && message.kind === "proposal" && message.status === "open")?.id
    : undefined;
  const canCreate = intent === "create" && !waiting && model.validation.success && messages.some((message) => message.role === "assistant" && message.kind === "proposal" && message.status === "applied");
  const canSave = intent === "save" && !waiting && model.dirty && model.validation.success;

  useEffect(() => {
    const node = threadRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages]);

  useEffect(() => {
    setChatRef.current(persistable(messages));
  }, [messages]);

  useEffect(() => {
    if (!dispatch || model.prompt !== dispatch) return;
    setDispatch(null);
    void generateRef.current();
    setPromptRef.current("");
  }, [dispatch, model.prompt]);

  useEffect(() => {
    const pending = messages.find((message): message is PendingMessage => message.role === "assistant" && message.kind === "pending");
    if (!pending) {
      if (!model.busy) wasBusy.current = false;
      return;
    }
    if (settled.current === pending.id) return;
    if (model.busy) {
      wasBusy.current = true;
      return;
    }
    const proposal = model.proposal && model.proposal !== pending.baselineProposal ? model.proposal : null;
    const changedError = model.aiError && model.aiError !== pending.baselineError ? model.aiError : "";
    let replacement: ThreadMessage | null = null;
    if (proposal?.result.type === "clarification") {
      replacement = {
        id: pending.id,
        role: "assistant",
        kind: "question",
        question: proposal.result.question,
        options: proposal.result.options ?? [],
      };
    } else if (proposal?.result.type === "proposal") {
      const changes = strategyChanges(proposal.base, proposal.result.strategy);
      if (!model.stale) model.apply();
      replacement = {
        id: pending.id,
        role: "assistant",
        kind: "proposal",
        explanation: proposal.result.explanation,
        changes,
        status: model.stale ? "open" : "applied",
      };
    } else if (changedError || wasBusy.current) {
      replacement = {
        id: pending.id,
        role: "assistant",
        kind: "text",
        text: changedError || model.aiError || "Diskari could not generate a proposal.",
        tone: "error",
      };
    }
    if (!replacement) return;
    settled.current = pending.id;
    wasBusy.current = false;
    setMessages((current) => current.map((message) => message.id === pending.id ? replacement : message));
  }, [messages, model.busy, model.proposal, model.aiError]);

  function send(text: string) {
    const description = text.trim();
    if (!description || waiting || dispatch) return;
    const user: UserMessage = { id: messageId(), role: "user", text: description };
    if (!model.validation.success) {
      setMessages((current) => [...current, user, {
        id: messageId(),
        role: "assistant",
        kind: "text",
        text: "Fix the highlighted fields before asking OpenAI to revise this draft.",
        tone: "error",
      }]);
      model.setPrompt("");
      setDraft("");
      return;
    }
    setMessages((current) => [
      ...current.map((message) => message.role === "assistant" && message.kind === "proposal" && message.status === "open"
        ? { ...message, status: "superseded" as const }
        : message),
      user,
      {
        id: messageId(),
        role: "assistant",
        kind: "pending",
        baselineProposal: model.proposal,
        baselineError: model.aiError,
      },
    ]);
    const requestPrompt = promptFor(messages, description);
    setDispatch(requestPrompt);
    if (model.prompt !== requestPrompt) model.setPrompt(requestPrompt);
    setDraft("");
    setAnswer("");
  }

  function apply(id: string) {
    const proposal = model.proposal;
    if (!proposal || model.stale || proposal.result.type !== "proposal") return;
    if (!strategyChanges(proposal.base, proposal.result.strategy).length) return;
    model.apply();
    setMessages((current) => current.map((message) => message.id === id && message.role === "assistant" && message.kind === "proposal"
      ? { ...message, status: "applied" }
      : message));
  }

  function dismiss(id: string) {
    model.setProposal(null);
    setMessages((current) => current.map((message) => message.id === id && message.role === "assistant" && message.kind === "proposal"
      ? { ...message, status: "dismissed" }
      : message));
  }

  return <div className={`bot-chat-layout${strategyOpen ? " strategy-open" : ""}`}>
    <section className={`bot-chat${started ? " has-thread" : " is-empty"}`} aria-label="Strategy chat" aria-busy={waiting}>
      <div className={`bot-chat-toolbar${toolbar ? " has-actions" : ""}`}>
        {toolbar}
        <button type="button" className="secondary-button bot-chat-strategy" onClick={() => setStrategyOpen(true)}>Strategy</button>
      </div>
      {model.feedback && <div className="bot-chat-feedback">
        <p><strong>Feedback from @{model.feedback.author}</strong>{model.feedback.text}</p>
        <button type="button" className="icon-button" aria-label="Remove feedback" onClick={() => model.setFeedback(null)}><X size={16} /></button>
      </div>}
      <h1 className={started ? "sr-only" : undefined}>{heading}</h1>
      {openQuestion < 0 && <Composer value={draft} waiting={waiting} placeholder={placeholder} onChange={setDraft} onSend={send} />}
      {started && <div className="bot-chat-thread" ref={threadRef} role="log" aria-live="polite" aria-relevant="additions">
        {messages.map((message, index) => {
          if (message.role === "user") return <p className="bot-chat-message user" key={message.id}>{message.text}</p>;
          if (message.kind === "pending") return <p className="bot-chat-message assistant bot-chat-pending" key={message.id}>Drafting the strategy…</p>;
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
              {open && choices.length < 2 && <form className="bot-chat-answer" onSubmit={(event) => { event.preventDefault(); send(answer); }}>
                <textarea aria-label="Your answer" rows={3} maxLength={2000} value={answer} disabled={waiting}
                  onChange={(event) => setAnswer(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      send(answer);
                    }
                  }} />
                <button className="primary-button bot-chat-send" type="submit" aria-label="Send answer" disabled={waiting || !answer.trim()}>
                  <ArrowUp size={16} />
                </button>
              </form>}
            </div>;
          }
          const liveProposal = message.id === liveProposalId;
          return <div className="bot-chat-message assistant" key={message.id}>
            <p>{message.explanation}</p>
            {message.changes.length > 0 ? <dl className="changes">
              {message.changes.map((change) => <div key={change.label}>
                <dt>{change.label}</dt>
                <dd><span>{change.before || "Empty"}</span><span>{change.after || "Empty"}</span></dd>
              </div>)}
            </dl> : <p className="text-muted">The proposed rules match your draft.</p>}
            {liveProposal && <>
              {model.stale && <p className="notice error">The draft changed after this request. Generate a fresh proposal to apply it.</p>}
              <div className="button-row">
                <button type="button" className="secondary-button" onClick={() => dismiss(message.id)}>Dismiss</button>
                <button type="button" className="primary-button" disabled={model.stale || !message.changes.length} onClick={() => apply(message.id)}>
                  <Check size={16} /> Apply to draft
                </button>
              </div>
            </>}
            {message.status === "open" && !model.proposal && <p className="text-muted">Not applied.</p>}
            {message.status === "applied" && <p className="text-muted">Added to the draft.</p>}
          </div>;
        })}
      </div>}
      {(canCreate || canSave) && <div className="bot-chat-save">
        {canSave && <button type="button" className="primary-button" onClick={() => { save(); }}>Save revision</button>}
        {canCreate && <button type="button" className="primary-button" onClick={createBot}>Create bot</button>}
      </div>}
      {!started && <div className="bot-chat-examples">
        {promptExamples.map((example) => <button key={example.label} type="button" className="bot-chat-example" onClick={() => send(example.text)} disabled={waiting}>
          <span>{example.label}</span>
          {example.text}
        </button>)}
      </div>}
    </section>
    <aside className="bot-chat-side" aria-label="Strategy">
      <div className="bot-chat-side-bar">
        <button type="button" className="secondary-button" onClick={() => setStrategyOpen(false)}>Back to chat</button>
      </div>
      <RuleEditor model={model} onSave={onSave} intent={intent} />
      <StrategyPreview model={model} onReplay={onReplay} intent={intent} />
    </aside>
  </div>;
}
