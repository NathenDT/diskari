import { useEffect, useMemo, useRef, useState } from "react";
import {
  newStrategy, parseDraft, sameKalshiTarget, toDraft, type CommunityExample, type KalshiTarget, type StrategyDraft,
} from "@diskari/core";
import {
  botId, botKalshiTarget, localId, sameDocument, starter, useBotPersistence,
  type Bot, type ChatMessage, type ReplayHistoryStore, type RunSummary, type WorkspaceStore,
} from "./persistence";
import { proposalErrorMessage, requestBotProposal, type ProposalState } from "./proposal";
import type { ReplayShare } from "./replay";

export { botKalshiTarget, btc15mBot, localId } from "./persistence";
export type { Bot, ChatMessage, Revision, RunSummary } from "./persistence";
export { createSupabaseWorkspaceStore, type FeedEntry } from "./supabase";
export { feedTabLabels, feedTabs, savedBotSnapshots, useFeed, type FeedPageError, type FeedTab, type FeedTabState, type FeedThread } from "./feed";
export { feedSuggestionError, feedSuggestionMissing, feedSuggestionPrompt, feedSuggestionRevision, useFeedSuggestion, useOpenFeedSuggestion, type FeedSuggestionLink } from "./feed-suggestion";
export { useDemoDiscussion } from "./demo-discussion";
export { useManagedAccounts } from "./managed-accounts";
export { useBotChatSession } from "./bot-chat-session";
export { useBotChatReplay } from "./bot-chat-replay";
export { useChatReplays, type ChatReplayState, type ReplayInput } from "./chat-replay";
export { useSeriesReplay, seriesReplayCoverage, seriesReplayMetrics, seriesReplayRange, type SeriesReplaySetup } from "./series-replay";
export { proposalErrorMessage, requestBotProposal, type ProposalState } from "./proposal";
export { comparisonToPublish, defaultReplay, defaultRange, executeRun, replayInput, replayVersionLabel, useReplaySetup, type ReplayShare, type RunView } from "./replay";
export { kalshiMarketChoices, kalshiQuotePreview, requestKalshiMarket } from "./kalshi-history";

type Feedback = { author: string; text: string };
type ActiveRequest = { botId: string; controller: AbortController };

export function useWorkspace(store: WorkspaceStore, replayStorage: ReplayHistoryStore, accountId: string, proposalUrl: string, editingNew = false, beta = false) {
  const {
    workspace, setWorkspace, runs, setRuns, ready, syncStatus, storageError, retrySync, reloadWorkspace,
  } = useBotPersistence(store, replayStorage, accountId, beta);
  const state = { ...workspace, runs };
  const [prompt, setPrompt] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [proposal, setProposal] = useState<ProposalState | null>(null);
  const [busy, setBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [pending, setPending] = useState<Bot | null>(null);
  const [replayVersions, setReplayVersions] = useState<Record<string, number>>({});
  const [comparisonShare, setComparisonShare] = useState<(ReplayShare & { id: string }) | null>(null);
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
  const target = beta ? undefined : botKalshiTarget(subject);
  const savedTarget = beta ? undefined : latest?.kalshiTarget ?? (subject?.kalshiTarget ? undefined : target);
  const dirty = Boolean(subject && (!latest || !sameDocument(subject.draft, toDraft(latest.strategy))
    || !sameKalshiTarget(target, savedTarget)));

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
    const market = beta ? undefined : botKalshiTarget(current);
    const revision = { number: 1, savedAt: Date.now(), strategy: parsed.data, ...(market ? { kalshiTarget: market } : {}) };
    const created: Bot = { ...current, draft: toDraft(revision.strategy), revisions: [revision], paperPromptPending: true };
    publishNew(created);
    return created.id;
  }

  function startChat(message: Extract<ChatMessage, { role: "user" }>, fallbackTitle: string) {
    const current = pendingRef.current;
    if (!ready || !editingRef.current || !current) return null;
    const nameChat = !current.draft.name.trim() || current.draft.name === newStrategy.name;
    const created = {
      ...current,
      draft: nameChat ? { ...current.draft, name: fallbackTitle } : current.draft,
      messages: [...(current.messages ?? []), message].slice(-80),
    };
    publishNew(created);
    return { created, nameChat };
  }

  function publishNew(created: Bot) {
    suppressNew.current = true;
    editingRef.current = false;
    pendingRef.current = null;
    setPending(null);
    resetAssistant();
    setWorkspace((workspace) => ({ ...workspace, activeId: created.id, bots: [...workspace.bots, created] }));
  }

  function fork(example: CommunityExample, selectedFeedback: Feedback | null = null) {
    const existing = selectedFeedback ? state.bots.find((item) => item.source?.exampleId === example.id) : undefined;
    resetAssistant(selectedFeedback);
    if (existing) {
      setWorkspace((current) => ({ ...current, activeId: existing.id }));
      return existing;
    }
    const target = example.kalshiTarget ? { kalshiTarget: example.kalshiTarget } : {};
    const created: Bot = {
      id: nextBotId(),
      draft: toDraft(example.strategy),
      revisions: [{ number: 1, savedAt: Date.now(), strategy: example.strategy, ...target }],
      source: { exampleId: example.id, creator: example.creator, name: example.strategy.name },
      suggestedMarketId: example.marketId,
      ...target,
    };
    setWorkspace((current) => ({ ...current, activeId: created.id, bots: [...current.bots, created] }));
    return created;
  }

  function updateBot(id: string, update: (bot: Bot) => Bot) {
    const currentPending = pendingRef.current;
    if (currentPending?.id === id) {
      const next = update(currentPending);
      if (next === currentPending) return;
      pendingRef.current = next;
      setPending(next);
      return;
    }
    setWorkspace((current) => {
      const existing = current.bots.find((item) => item.id === id);
      if (!existing) return current;
      const next = update(existing);
      if (next === existing) return current;
      return { ...current, bots: current.bots.map((item) => item.id === id ? next : item) };
    });
  }

  function setChat(messages: ChatMessage[] | ((current: ChatMessage[]) => ChatMessage[]), id = subject?.id) {
    if (!id) return;
    updateBot(id, (current) => {
      const stored = (typeof messages === "function" ? messages(current.messages ?? []) : messages).slice(-80);
      const next = stored.length ? stored : undefined;
      return sameDocument(current.messages, next) ? current : { ...current, messages: next };
    });
  }

  function updateDraft(update: (draft: StrategyDraft) => StrategyDraft) {
    if (subject) updateBot(subject.id, (current) => ({ ...current, draft: update(current.draft) }));
  }

  function setKalshiTarget(market: KalshiTarget) {
    if (subject) updateBot(subject.id, (current) => withTarget(current, market));
  }

  function save() {
    if (!ready || !subject || editingRef.current || !validation.success) return null;
    if (!dirty && latest) return latest;
    const revision = {
      number: (latest?.number ?? 0) + 1, savedAt: Date.now(), strategy: validation.data,
      ...(target ? { kalshiTarget: target } : {}),
    };
    const savedId = subject.id;
    setWorkspace((current) => ({
      ...current,
      bots: current.bots.map((item) => item.id === savedId
        ? { ...item, draft: toDraft(revision.strategy), revisions: [...item.revisions, revision],
            ...(!beta && !latest ? { paperPromptPending: true as const } : {}) }
        : item),
    }));
    return revision;
  }

  function savePaperTarget(market: KalshiTarget) {
    if (!ready || !subject || !latest || editingRef.current) return;
    updateBot(subject.id, (current) => {
      const revision = current.revisions.at(-1);
      if (!revision || revision.number !== latest.number) return current;
      return {
        ...withTarget(current, market),
        revisions: [...current.revisions, { ...revision, number: revision.number + 1, savedAt: Date.now(), kalshiTarget: market }],
      };
    });
  }

  function dismissPaperPrompt() {
    if (subject) updateBot(subject.id, (current) => ({ ...current, paperPromptPending: undefined }));
  }

  function nameChat(id: string, previousName: string, name: string) {
    updateBot(id, (current) => current.draft.name === previousName
      ? { ...current, draft: { ...current.draft, name } } : current);
  }

  async function generate() {
    if (request.current) return;
    const description = prompt.trim() || (feedback ? "Apply the selected feedback if it can be expressed in the available strategy rules." : "");
    if (!subject) return setAiError("Create a bot before asking for a revision.");
    if (!description) return setAiError("Describe a strategy, or choose a starter prompt.");

    setAiError("");
    setProposal(null);
    const controller = new AbortController();
    const active = { controller, botId: subject.id };
    request.current = active;
    setBusy(true);
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const next = await requestBotProposal(proposalUrl, subject, { prompt: description, feedback: feedback?.text }, controller.signal);
      if (request.current === active) setProposal(next);
    } catch (error) {
      if (request.current === active) setAiError(proposalErrorMessage(error, controller.signal));
    } finally {
      clearTimeout(timeout);
      if (request.current === active) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  function isProposalStale(next: ProposalState) {
    return !subject || next.botId !== subject.id || !sameDocument(next.base, subject.draft)
      || !sameKalshiTarget(next.baseTarget, target);
  }

  const stale = Boolean(proposal && isProposalStale(proposal));

  function apply() {
    if (!proposal) return;
    const applied = applyProposal(proposal);
    if (applied) setProposal(null);
    return applied;
  }

  function applyProposal(next: ProposalState) {
    if (isProposalStale(next) || next.result.type !== "proposal") return;
    const { strategy, kalshiTarget: proposedTarget, kalshiIssue } = next.result;
    updateBot(next.botId, (current) => {
      const updated = { ...current, draft: toDraft(strategy) };
      return proposedTarget ? withTarget(updated, proposedTarget) : updated;
    });
    setAiError("");
    return { botId: next.botId, strategy, target: kalshiIssue ? undefined : proposedTarget ?? target };
  }

  function record(runs: RunSummary[]) {
    setRuns((current) => [...runs, ...current].slice(0, 30));
  }

  function setReplayVersion(id: string, version: number) {
    setReplayVersions((current) => ({ ...current, [id]: version }));
  }

  return {
    state, bot, subject, target, ready, syncStatus, storageError, retrySync, reloadWorkspace,
    validation, latest, dirty, select, create, beginNew, commitNew, startChat, nameChat, remove, fork, updateDraft, setChat, setKalshiTarget, save, savePaperTarget, dismissPaperPrompt,
    prompt, setPrompt, feedback, setFeedback, proposal, setProposal, busy, aiError, generate, stale, isProposalStale, apply, applyProposal, record,
    replayVersions, setReplayVersion, comparisonShare, setComparisonShare,
  };
}

function withTarget(bot: Bot, target: KalshiTarget): Bot {
  return {
    ...bot, kalshiTarget: target,
    kalshiSeries: target.kind === "series" ? target.ticker : undefined,
  };
}

export type WorkspaceModel = ReturnType<typeof useWorkspace>;

export type { BotWorkspace } from "./persistence";
export { paperActivityLabel, paperPercent, paperReturnChart, paperReturnPercent, paperStatusLabel, paperSignedPercent, snapshotReturnChart, usePaperDeployment, type PaperReturnChartData } from "./paper";

export { botDeploymentLabel, botHostingLabel, returnsImagePath, useBotHosting, type BotHostingStatus } from "./bot-hosting";

export { betaCountdown, betaFillCopy, betaRoundLabel, betaTime, useBetaEnrollment, useBetaFills, useBetaPaper, type BetaRun } from "./beta-paper";
