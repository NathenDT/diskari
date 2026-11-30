import { useEffect, useMemo, useRef, useState } from "react";
import {
  defaultReplay, marketRange, newStrategy, parseDraft, parseUtcInput, priceUnits, runReplay,
  strategySpec, toDraft, type CommunityExample, type Market, type Proposal, type ReplayResult, type StrategyDraft,
} from "@diskari/core";
import {
  localId, sameDocument, starter, useBotPersistence,
  type Bot, type ReplayHistoryStore, type Revision, type RunSummary, type WorkspaceStore,
} from "./persistence";

export { localId } from "./persistence";
export type { Bot, Revision, RunSummary } from "./persistence";
export { createSupabaseWorkspaceStore } from "./supabase";
export { defaultReplay } from "@diskari/core";

export type RunView = { revision: Revision; result: ReplayResult; market: Market; primary: RunSummary };
type Feedback = { author: string; text: string };
type ProposalState = { botId: string; base: StrategyDraft; result: Proposal };
type ActiveRequest = { botId: string; controller: AbortController };

export function useWorkspace(store: WorkspaceStore, replayStorage: ReplayHistoryStore, accountId: string, proposalUrl: string) {
  const {
    workspace, setWorkspace, runs, setRuns, ready, syncStatus, storageError, retrySync, reloadWorkspace,
  } = useBotPersistence(store, replayStorage, accountId);
  const state = { ...workspace, runs };
  const [prompt, setPrompt] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [proposal, setProposal] = useState<ProposalState | null>(null);
  const [busy, setBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const request = useRef<ActiveRequest | null>(null);

  useEffect(() => () => { request.current?.controller.abort(); }, []);

  const bot = state.bots.find((item) => item.id === state.activeId) ?? state.bots[0];
  const validation = useMemo(() => parseDraft(bot.draft), [bot.draft]);
  const latest = bot.revisions.at(-1);
  const dirty = !latest || !sameDocument(bot.draft, toDraft(latest.strategy));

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
    if (id === bot.id) return;
    resetAssistant();
    setWorkspace((current) => ({ ...current, activeId: id }));
  }

  function create() {
    const created: Bot = { id: localId(), draft: toDraft(newStrategy), revisions: [], suggestedMarketId: starter.suggestedMarketId };
    resetAssistant();
    setWorkspace((current) => ({ ...current, activeId: created.id, bots: [...current.bots, created] }));
    return created;
  }

  function fork(example: CommunityExample, selectedFeedback: Feedback | null = null) {
    const existing = selectedFeedback ? state.bots.find((item) => item.source?.exampleId === example.id) : undefined;
    resetAssistant(selectedFeedback);
    if (existing) {
      setWorkspace((current) => ({ ...current, activeId: existing.id }));
      return existing;
    }
    const created: Bot = {
      id: localId(),
      draft: toDraft(example.strategy),
      revisions: [{ number: 1, savedAt: Date.now(), strategy: example.strategy }],
      source: { exampleId: example.id, creator: example.creator, name: example.strategy.name },
      suggestedMarketId: example.marketId,
    };
    setWorkspace((current) => ({ ...current, activeId: created.id, bots: [...current.bots, created] }));
    return created;
  }

  function updateDraft(update: (draft: StrategyDraft) => StrategyDraft) {
    setWorkspace((current) => ({
      ...current,
      bots: current.bots.map((item) => item.id === current.activeId ? { ...item, draft: update(item.draft) } : item),
    }));
  }

  function save() {
    if (!ready || !validation.success) return null;
    if (!dirty && latest) return latest;
    const revision = { number: (latest?.number ?? 0) + 1, savedAt: Date.now(), strategy: validation.data };
    setWorkspace((current) => ({
      ...current,
      bots: current.bots.map((item) => item.id === bot.id
        ? { ...item, draft: toDraft(revision.strategy), revisions: [...item.revisions, revision] }
        : item),
    }));
    return revision;
  }

  async function generate() {
    if (request.current) return;
    const description = prompt.trim() || (feedback ? "Apply the selected feedback if it can be expressed in the available strategy rules." : "");
    if (!description) return setAiError("Describe a strategy, or choose a starter prompt.");
    if (!validation.success) return setAiError("Fix the highlighted fields before asking OpenAI to revise this draft.");
    if (!proposalUrl) return setAiError("Set EXPO_PUBLIC_API_URL to connect to the Diskari development API.");
    setAiError("");
    setProposal(null);
    const controller = new AbortController();
    const active = { controller, botId: bot.id };
    const base = bot.draft;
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

  const stale = Boolean(proposal && (proposal.botId !== bot.id || !sameDocument(proposal.base, bot.draft)));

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
    state, bot, ready, syncStatus, storageError, retrySync, reloadWorkspace,
    validation, latest, dirty, select, create, fork, updateDraft, save,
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
