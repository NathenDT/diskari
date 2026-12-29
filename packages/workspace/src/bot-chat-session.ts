import { strategyChanges, strategyFields } from "@diskari/core";
import type { WorkspaceModel } from "./index";
import { localId, type ChatMessage } from "./persistence";
import { proposalErrorMessage, requestBotProposal, type ProposalState } from "./proposal";
import { useEffect, useRef, useState } from "react";

type Turn = { turnId: string; proposal?: ProposalState; fromFeed?: boolean };

function titleFromMessage(message: string) {
  const title = message.trim().replace(/\s+/g, " ");
  if (title.length <= 60) return title;
  const prefix = title.slice(0, 59).replace(/[\uD800-\uDBFF]$/, "");
  const boundary = prefix.lastIndexOf(" ");
  return `${boundary >= 32 ? prefix.slice(0, boundary) : prefix}…`;
}

function promptFor(history: ChatMessage[], next: string) {
  const lines = history.flatMap((message) => {
    if (message.role === "user") return [`User: ${message.text}`];
    if (message.kind === "question") return [`Assistant: ${message.question}`];
    if (message.kind === "proposal") return [`Assistant: ${message.explanation}`];
    return [];
  });
  lines.push(`User: ${next}`);
  return lines.join("\n").slice(-2000);
}

export function useBotChatSession(model: WorkspaceModel, url: string, openBot: (id: string) => void, options: {
  kalshi?: boolean; beta?: boolean; accessToken?: () => Promise<string>;
} = {}) {
  const [turns, setTurns] = useState<Record<string, Turn>>({});
  const active = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const requests = active.current;
    return () => {
      requests.forEach((controller) => controller.abort());
      requests.clear();
    };
  }, []);

  function clearTurn(botId: string) {
    setTurns((current) => {
      const next = { ...current };
      delete next[botId];
      return next;
    });
  }

  async function send(text: string, creating: boolean, feedFeedback?: string) {
    const description = text.trim();
    let subject = model.subject;
    if (!description || !subject || active.current.has(subject.id)) return;
    const history = subject.messages ?? [];
    const user: ChatMessage = { id: localId(), role: "user", text: description };
    let nameChat = false;
    if (creating) {
      const started = model.startChat(user, titleFromMessage(description));
      if (!started) return;
      subject = started.created;
      nameChat = started.nameChat;
    } else {
      model.setChat((messages) => [
        ...messages.map((message) => message.role === "assistant" && message.kind === "proposal" && message.status === "open"
          ? { ...message, status: "superseded" as const } : message),
        user,
      ], subject.id);
    }

    const botId = subject.id;
    const turnId = localId();
    const controller = new AbortController();
    active.current.set(botId, controller);
    setTurns((current) => ({ ...current, [botId]: { turnId } }));
    const timer = globalThis.setTimeout(() => controller.abort(), 45_000);
    if (creating) openBot(botId);

    try {
      const proposal = await requestBotProposal(url, subject, {
        kalshi: options.kalshi, beta: options.beta, accessToken: options.accessToken ? await options.accessToken() : undefined,
        chat: true, prompt: promptFor(history, description), nameChat, feedback: feedFeedback ?? model.feedback?.text,
      }, controller.signal);
      if (active.current.get(botId) !== controller) return;

      const result = proposal.result;
      const title = nameChat && typeof result.chatTitle === "string" ? result.chatTitle.trim() : "";
      if (title && title.length <= 60) {
        model.nameChat(botId, proposal.base.name, title);
        proposal.base = { ...proposal.base, name: title };
      }

      if (result.type === "clarification") {
        model.setChat((messages) => [...messages, {
          id: turnId, role: "assistant", kind: "question", question: result.question, options: result.options ?? [],
        }], botId);
        clearTurn(botId);
      } else {
        const { strategy, explanation, kalshiTarget, kalshiIssue } = result;
        const full = !subject.revisions.length && !history.some((message) => message.role === "assistant"
          && message.kind === "proposal" && message.status === "applied");
        const changes = full
          ? strategyFields(strategy).map(({ label, value }) => ({ label, before: "", after: value }))
          : strategyChanges(proposal.base, strategy);
        model.setChat((messages) => [...messages, {
          id: turnId, role: "assistant", kind: "proposal", explanation, changes, status: "open",
          target: kalshiTarget ?? proposal.baseTarget, kalshiIssue, full,
        }], botId);
        setTurns((current) => ({ ...current, [botId]: { turnId, proposal, fromFeed: Boolean(feedFeedback) } }));
      }
    } catch (error) {
      if (active.current.get(botId) !== controller) return;
      model.setChat((messages) => [...messages, {
        id: turnId, role: "assistant", kind: "text", tone: "error", text: proposalErrorMessage(error, controller.signal),
      }], botId);
      clearTurn(botId);
    } finally {
      globalThis.clearTimeout(timer);
      if (active.current.get(botId) === controller) active.current.delete(botId);
    }
  }

  return { send, turns, clearTurn };
}
