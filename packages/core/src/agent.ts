import { z } from "zod";
import { minuteMs } from "./market";
import type { ContractSide, StrategySide, StrategySpec } from "./strategy";

// The model estimates the event. Code compares that estimate with the quote
// and still applies size, cost, and cooldown. Matches the split used by
// Kalshi news bots: the model proposes a probability, and a threshold decides.
export const agentMinConviction = 6;
export const agentIntervalMs = 5 * minuteMs;

export const agentForecast = z.strictObject({
  probabilityYes: z.number().int().min(0).max(100),
  conviction: z.number().int().min(1).max(10),
  rationale: z.string().trim().min(1).max(400),
});
export type AgentForecast = z.infer<typeof agentForecast>;

export type AgentContext = {
  ticker: string;
  title: string;
  rules: string;
  brief: string;
  side: StrategySide;
  yesBidCents: number;
  yesAskCents: number;
  minutesToClose: number;
  position: ContractSide | "flat";
};

export type AgentAsker = (context: AgentContext) => Promise<AgentForecast | null>;

export const agentInstructions = `
You estimate the chance that a binary event contract resolves YES.
Read the market title and rules, then the operator's brief.
Return probabilityYes from 0 to 100 as your own estimate. Do not copy the quoted midpoint.
conviction is an integer from 1 to 10. Use 6 or higher only when the title, rules, and brief support a view.
rationale is one or two sentences about the event.
You do not choose a size, a price, or an order. Another program compares your probability with the quote.
`.trim();

export type AgentDecision =
  | { kind: "hold" }
  | { kind: "enter"; side: ContractSide }
  | { kind: "exit" };

export function decideAgent(
  strategy: StrategySpec,
  forecast: AgentForecast,
  yesMidpointCents: number,
  position: ContractSide | null,
): AgentDecision {
  const agent = strategy.agent;
  if (!agent || forecast.conviction < agentMinConviction) return { kind: "hold" };
  const edge = forecast.probabilityYes - yesMidpointCents;
  const yesUnderpriced = edge >= agent.minEdgeCents;
  const noUnderpriced = -edge >= agent.minEdgeCents;
  if (position) {
    if (!strategy.exit) return { kind: "hold" };
    const supports = position === "yes" ? yesUnderpriced : noUnderpriced;
    return supports ? { kind: "hold" } : { kind: "exit" };
  }
  // The estimate chooses the contract. A saved YES or NO side does not override it.
  const side: ContractSide | null = yesUnderpriced ? "yes" : noUnderpriced ? "no" : null;
  return side ? { kind: "enter", side } : { kind: "hold" };
}
