import { kalshiTarget, newStrategy, parseDraft, strategySpec, toDraft, type KalshiTarget, type Proposal, type StrategyDraft } from "@diskari/core";
import { botKalshiTarget, sameDocument, type Bot } from "./persistence";

export type ProposalState = { botId: string; base: StrategyDraft; baseTarget?: KalshiTarget; result: Proposal };

export async function requestBotProposal(url: string, bot: Bot, { prompt, feedback, kalshi = false, nameChat = false, chat = false, beta = false, accessToken }: {
  prompt: string; feedback?: string; kalshi?: boolean; nameChat?: boolean; chat?: boolean; beta?: boolean; accessToken?: string;
}, signal: AbortSignal): Promise<ProposalState> {
  const base = bot.draft;
  const parsed = parseDraft(base);
  if (!parsed.success) throw new Error("Fix the highlighted fields before asking OpenAI to revise this draft.");
  if (!url) throw new Error("Set EXPO_PUBLIC_API_URL to connect to the Diskari development API.");

  const baseTarget = botKalshiTarget(bot);
  const applied = bot.messages?.some((message) => message.role === "assistant"
    && message.kind === "proposal" && message.status === "applied");
  const comparisonDraft = (kalshi || chat) && bot.messages?.some((message) => message.role === "user")
    ? { ...base, name: newStrategy.name } : base;
  const starting = !bot.revisions.length && !baseTarget && !applied && sameDocument(comparisonDraft, toDraft(newStrategy));
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(beta ? { "X-Diskari-Trading-Profile": "beta" } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    ...(accessToken ? { credentials: "omit" as const } : {}),
    body: JSON.stringify({
      prompt,
      currentStrategy: starting ? null : parsed.data,
      ...(feedback ? { feedback } : {}),
      ...(kalshi ? { kalshi: { currentTarget: baseTarget ?? null, ...(nameChat ? { nameChat: true } : {}) } } : {}),
    }),
    signal,
  });
  const result = await response.json() as Proposal | { error: string };
  if ("error" in result) throw new Error(result.error);
  if (!response.ok || !["proposal", "clarification"].includes(result.type)) throw new Error("Diskari could not read the AI response.");
  if (result.type === "proposal" && (!strategySpec.safeParse(result.strategy).success
    || (result.kalshiTarget && !kalshiTarget.safeParse(result.kalshiTarget).success))) {
    throw new Error("The proposal contains invalid rules or market data.");
  }
  return { botId: bot.id, base, baseTarget, result };
}

export function proposalErrorMessage(error: unknown, signal: AbortSignal) {
  return signal.aborted ? "The AI request timed out. Try again."
    : error instanceof TypeError ? "Diskari could not reach the AI server. Check the API connection."
    : error instanceof Error ? error.message : "Diskari could not generate a proposal.";
}
