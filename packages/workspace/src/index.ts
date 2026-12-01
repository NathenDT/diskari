import { useEffect, useMemo, useRef, useState } from "react";
import {
  marketRange, newStrategy, parseDraft, parseUtcInput, priceUnits, runReplay,
  strategySpec, toDraft, type CommunityExample, type Market, type Proposal, type ReplayResult, type StrategyDraft,
} from "@diskari/core";
import {
  botId, localId, sameDocument, starter, useBotPersistence,
  type Bot, type ChatMessage, type ReplayHistoryStore, type Revision, type RunSummary, type WorkspaceStore,
} from "./persistence";

export { btc15mBot, localId } from "./persistence";
export type { Bot, ChatMessage, Revision, RunSummary } from "./persistence";
export { createSupabaseWorkspaceStore, type FeedEntry } from "./supabase";
export { savedBotSnapshots, useFeed } from "./feed";
export { useDemoDiscussion } from "./demo-discussion";

export type RunView = { revision: Revision; result: ReplayResult; market: Market; primary: RunSummary };
type Feedback = { author: string; text: string };
type ProposalState = { botId: string; base: StrategyDraft; result: Proposal };
type ActiveRequest = { botId: string; controller: AbortController };

export const defaultReplay = { cash: "1000", fee: "0.02" };

export function useWorkspace(store: WorkspaceStore, replayStorage: ReplayHistoryStore, accountId: string, proposalUrl: string, editingNew = false) {
  const {
    workspace, setWorkspace, runs, setRuns, ready, syncStatus, storageError, retrySync, reloadWorkspace,
  } = useBotPersistence(store, replayStorage, accountId);
  const state = { ...workspace, runs };
  const [prompt, setPrompt] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [proposal, setProposal] = useState<ProposalState | null>(null);
  const [busy, setBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [pending, setPending] = useState<Bot | null>(null);
  const request = useRef<ActiveRequest | null>(null);
  const pendingRef = useRef<Bot | null>(null);
  const editingRef = useRef(false);
  const suppressNew = useRef(false);
  const resetOnNew = useRef(false);

  useEffect(() => () => { request.current?.controller.abort(); }, []);

  const bot = state.bots.find((item) => item.id === state.activeId) ?? state.bots[0];

  function nextBotId() {
    return botId([...state.bots.map((item) => item.id), pendingRef.current?.id].filter((id) => id !== undefined));
  }

  function beginNew() {
    if (pendingRef.current) return pendingRef.current;
    const created: Bot = {
      id: nextBotId(), draft: toDraft(newStrategy), revisions: [], suggestedMarketId: starter.suggestedMarketId,
    };
    pendingRef.current = created;
    resetOnNew.current = true;
    setPending(created);
    return created;
  }

  if (!editingNew) suppressNew.current = false;
  else if (!suppressNew.current) beginNew();
  editingRef.current = editingNew && !suppressNew.current && pendingRef.current !== null;
  const subject = editingRef.current && pendingRef.current ? pendingRef.current : bot;
  const validation = useMemo(() => parseDraft(subject ? subject.draft : toDraft(newStrategy)), [subject]);
  const latest = subject?.revisions.at(-1);
  const dirty = Boolean(subject && (!latest || !sameDocument(subject.draft, toDraft(latest.strategy))));

  useEffect(() => {
    if (!resetOnNew.current) return;
    resetOnNew.current = false;
    resetAssistant();
  }, [pending]);

  function resetAssistant(nextFeedback: Feedback | null = null) {
    request.current?.controller.abort();
    request.current = null;
    setBusy(false);
    setProposal(null);
    setAiError("");
    setPrompt("");
    setFeedback(nextFeedback);
  }

  function select(id: string) {
    if (id === bot?.id || !state.bots.some((item) => item.id === id)) return;
    resetAssistant();
    setWorkspace((current) => ({ ...current, activeId: id }));
  }

  function create() {
    const created: Bot = { id: nextBotId(), draft: toDraft(newStrategy), revisions: [], suggestedMarketId: starter.suggestedMarketId };
    resetAssistant();
    setWorkspace((current) => ({ ...current, activeId: created.id, bots: [...current.bots, created] }));
    return created;
  }

  function remove(id: string) {
    if (!ready || !state.bots.some((item) => item.id === id)) return false;
    if (pendingRef.current?.id === id) {
      pendingRef.current = null;
      setPending(null);
    }
    resetAssistant();
    setWorkspace((current) => {
      const bots = current.bots.filter((item) => item.id !== id);
      const activeId = bots.some((item) => item.id === current.activeId) ? current.activeId : bots[0]?.id ?? "";
      return { ...current, bots, activeId };
    });
    return true;
  }

  function commitNew() {
    const current = pendingRef.current;
    if (!ready || !editingRef.current || !current) return null;
    const parsed = parseDraft(current.draft);
    if (!parsed.success) return null;
    const revision = { number: 1, savedAt: Date.now(), strategy: parsed.data };
    const created: Bot = { ...current, draft: toDraft(revision.strategy), revisions: [revision] };
    suppressNew.current = true;
    editingRef.current = false;
    pendingRef.current = null;
    setPending(null);
    resetAssistant();
    setWorkspace((workspace) => ({ ...workspace, activeId: created.id, bots: [...workspace.bots, created] }));
    return created.id;
  }

  function fork(example: CommunityExample, selectedFeedback: Feedback | null = null) {
    const existing = selectedFeedback ? state.bots.find((item) => item.source?.exampleId === example.id) : undefined;
    resetAssistant(selectedFeedback);
    if (existing) {
      setWorkspace((current) => ({ ...current, activeId: existing.id }));
      return existing;
    }
    const created: Bot = {
      id: nextBotId(),
      draft: toDraft(example.strategy),
      revisions: [{ number: 1, savedAt: Date.now(), strategy: example.strategy }],
      source: { exampleId: example.id, creator: example.creator, name: example.strategy.name },
      suggestedMarketId: example.marketId,
    };
    setWorkspace((current) => ({ ...current, activeId: created.id, bots: [...current.bots, created] }));
    return created;
  }

  function setChat(messages: ChatMessage[]) {
    const nextMessages = messages.slice(-80);
    const stored = nextMessages.length ? nextMessages : undefined;
    const currentPending = pendingRef.current;
    if (editingRef.current && currentPending) {
      if (sameDocument(currentPending.messages, stored)) return;
      const next = stored ? { ...currentPending, messages: stored } : { ...currentPending, messages: undefined };
      pendingRef.current = next;
      setPending(next);
      return;
    }
    setWorkspace((current) => {
      const bot = current.bots.find((item) => item.id === current.activeId);
      if (!bot || sameDocument(bot.messages, stored)) return current;
      return {
        ...current,
        bots: current.bots.map((item) => item.id === current.activeId ? { ...item, messages: stored } : item),
      };
    });
  }

  function updateDraft(update: (draft: StrategyDraft) => StrategyDraft) {
    const currentPending = pendingRef.current;
    if (editingRef.current && currentPending) {
      const next = { ...currentPending, draft: update(currentPending.draft) };
      pendingRef.current = next;
      setPending(next);
      return;
    }
    setWorkspace((current) => ({
      ...current,
      bots: current.bots.map((item) => item.id === current.activeId ? { ...item, draft: update(item.draft) } : item),
    }));
  }

  function save() {
    if (!ready || !subject || editingRef.current || !validation.success) return null;
    if (!dirty && latest) return latest;
    const revision = { number: (latest?.number ?? 0) + 1, savedAt: Date.now(), strategy: validation.data };
    const savedId = subject.id;
    setWorkspace((current) => ({
      ...current,
      bots: current.bots.map((item) => item.id === savedId
        ? { ...item, draft: toDraft(revision.strategy), revisions: [...item.revisions, revision] }
        : item),
    }));
    return revision;
  }

  async function generate() {
    if (request.current) return;
    const description = prompt.trim() || (feedback ? "Apply the selected feedback if it can be expressed in the available strategy rules." : "");
    if (!subject) return setAiError("Create a bot before asking for a revision.");
    if (!description) return setAiError("Describe a strategy, or choose a starter prompt.");
    if (!validation.success) return setAiError("Fix the highlighted fields before asking OpenAI to revise this draft.");
    if (!proposalUrl) return setAiError("Set EXPO_PUBLIC_API_URL to connect to the Diskari development API.");
    setAiError("");
    setProposal(null);
    const controller = new AbortController();
    const active = { controller, botId: subject.id };
    const base = subject.draft;
    request.current = active;
    setBusy(true);
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(proposalUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: description,
          currentStrategy: !latest && !hasEditedDraft(base) ? null : validation.data,
          ...(feedback ? { feedback: feedback.text } : {}),
        }),
        signal: controller.signal,
      });
      const result = await response.json() as Proposal | { error: string };
      if ("error" in result) throw new Error(result.error);
      if (!response.ok || !["proposal", "clarification"].includes(result.type)) throw new Error("Diskari could not read the AI response.");
      if (result.type === "proposal" && !strategySpec.safeParse(result.strategy).success) throw new Error("The proposal contains invalid rules.");
      if (request.current === active) setProposal({ botId: active.botId, base, result });
    } catch (error) {
      if (request.current === active) {
        setAiError(controller.signal.aborted ? "The AI request timed out. Try again."
          : error instanceof TypeError ? "Diskari could not reach the AI server. Check the API connection."
          : error instanceof Error ? error.message : "Diskari could not generate a proposal.");
      }
    } finally {
      clearTimeout(timeout);
      if (request.current === active) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  const stale = Boolean(subject && proposal && (proposal.botId !== subject.id || !sameDocument(proposal.base, subject.draft)));

  function apply() {
    if (!proposal || stale || proposal.result.type !== "proposal") return;
    const draft = toDraft(proposal.result.strategy);
    updateDraft(() => draft);
    setProposal(null);
    setAiError("");
  }

  function record(runs: RunSummary[]) {
    setRuns((current) => [...runs, ...current].slice(0, 30));
  }

  return {
    state, bot, subject, ready, syncStatus, storageError, retrySync, reloadWorkspace,
    validation, latest, dirty, select, create, beginNew, commitNew, remove, fork, updateDraft, setChat, save,
    prompt, setPrompt, feedback, setFeedback, proposal, setProposal, busy, aiError, generate, stale, apply, record,
  };
}

function hasEditedDraft(draft: StrategyDraft) {
  return !sameDocument(draft, toDraft(newStrategy));
}

export type WorkspaceModel = ReturnType<typeof useWorkspace>;

export function defaultRange(market: Market) {
  const { from, to } = marketRange(market);
  return { from, to, cash: priceUnits(defaultReplay.cash), fee: priceUnits(defaultReplay.fee) };
}

export function replayInput(from: string, to: string, cash: string, fee: string) {
  return { from: parseUtcInput(from), to: parseUtcInput(to), cash: priceUnits(cash), fee: priceUnits(fee) };
}

export function executeRun(botId: string, revision: Revision, market: Market, options: ReturnType<typeof replayInput>): RunView {
  const result = runReplay(revision.strategy, market, options);
  return {
    revision, result, market,
    primary: {
      id: localId(), botId, strategyName: revision.strategy.name, revision: revision.number,
      market: market.label, source: market.source, from: options.from, to: options.to,
      cash: options.cash, fee: options.fee, netPnl: result.netPnl, drawdown: result.drawdown, fills: result.fillCount,
    },
  };
}
