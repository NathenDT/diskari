import { z } from "zod";
import { kalshiTarget, type KalshiTarget } from "./kalshi-target";

export const signals = ["midpoint", "spread", "priceChange5m", "volume5m", "minutesToClose"] as const;
export const strategySides = ["yes", "no", "higher"] as const;
export type StrategySide = (typeof strategySides)[number];
export type ContractSide = Exclude<StrategySide, "higher">;
export const operators = ["lte", "gte", "lt", "gt"] as const;
export const signalInfo = {
  midpoint: { label: "Midpoint", unit: "¢", min: 0, max: 100 },
  spread: { label: "Bid–ask spread", unit: "¢", min: 0, max: 100 },
  priceChange5m: { label: "5-min price change", unit: "¢", min: -100, max: 100 },
  volume5m: { label: "5-min volume", unit: "contracts", min: 0, max: 1_000_000_000 },
  minutesToClose: { label: "Minutes to close", unit: "min", min: 0, max: 525_600 },
} satisfies Record<(typeof signals)[number], { label: string; unit: string; min: number; max: number }>;

export const operatorLabels = { lte: "≤", gte: "≥", lt: "<", gt: ">" } as const;
export const maxConditions = 8;

const conditionShape = z.strictObject({
  signal: z.enum(signals),
  operator: z.enum(operators),
  value: z.number(),
});
const groupShape = z.strictObject({
  match: z.enum(["all", "any"]),
  conditions: z.array(conditionShape),
});
const agentShape = z.strictObject({
  brief: z.string(),
  minEdgeCents: z.number(),
});

// The outline is also the provider's structured output contract. Business validation
// below is applied again at each boundary, including after an OpenAI response.
// `agent` is null for a price-rule bot. When set, paper trading asks a model about
// the event and the brief, then trades only if that estimate clears minEdgeCents.
export const strategyShape = z.strictObject({
  schemaVersion: z.literal(1),
  name: z.string(),
  description: z.string(),
  side: z.enum(strategySides),
  contracts: z.number(),
  maxEntryCostCents: z.number(),
  cooldownMinutes: z.number(),
  entry: groupShape,
  exit: groupShape.nullable(),
  agent: agentShape.nullable(),
});

function withAgent(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const hasAgent = Object.prototype.hasOwnProperty.call(record, "agent");
  const current = record.agent;
  let agent = current;
  if (!hasAgent) agent = null;
  else if (current && typeof current === "object" && !Array.isArray(current)) {
    const brief = (current as { brief?: unknown }).brief;
    if (typeof brief === "string" && brief !== brief.trim()) agent = { ...current, brief: brief.trim() };
  }
  if (agent === current && hasAgent) return value;
  return { ...record, agent };
}

const strategyRules = strategyShape.superRefine((strategy, context) => {
  const issue = (path: (string | number)[], message: string) => context.addIssue({ code: "custom", path, message });
  if (!strategy.name.trim() || strategy.name.length > 60) issue(["name"], "Enter a name of 1 to 60 characters.");
  if (strategy.description.length > 280) issue(["description"], "Keep the description to 280 characters.");
  const limits = [
    ["contracts", 1, 10_000, "Contracts"],
    ["maxEntryCostCents", 1, 10_000_000, "Maximum entry cost in cents"],
    ["cooldownMinutes", 0, 10_080, "Cooldown in minutes"],
  ] as const;
  for (const [field, min, max, label] of limits) {
    const value = strategy[field];
    if (!Number.isInteger(value) || value < min || value > max) {
      issue([field], `${label} must be a whole number from ${min} to ${max.toLocaleString("en-US")}.`);
    }
  }
  for (const group of ["entry", "exit"] as const) {
    const conditions = strategy[group]?.conditions;
    if (!conditions) continue;
    if (conditions.length < 1 || conditions.length > maxConditions) {
      issue([group, "conditions"], `Add 1 to ${maxConditions} conditions.`);
    }
    conditions.forEach(({ signal, value }, index) => {
      const { min, max, label, unit } = signalInfo[signal];
      if (value < min || value > max) {
        issue([group, "conditions", index, "value"], `${label} must be between ${min} and ${max} ${unit}.`);
      }
    });
  }
  if (strategy.agent) {
    const { brief, minEdgeCents } = strategy.agent;
    if (!brief || brief.length > 400) issue(["agent", "brief"], "Tell the agent what to weigh in 1 to 400 characters.");
    if (!Number.isInteger(minEdgeCents) || minEdgeCents < 1 || minEdgeCents > 40) {
      issue(["agent", "minEdgeCents"], "Minimum edge must be a whole number of cents from 1 to 40.");
    }
  }
});

// Saved revisions written before agent support omit the field. Treat that as price rules.
export const strategySpec = z.preprocess(withAgent, strategyRules);

export type StrategySpec = z.infer<typeof strategyRules>;
export type Condition = z.infer<typeof conditionShape>;
export type RuleGroup = z.infer<typeof groupShape>;
export type RuleField = "entry" | "exit";
export type StrategyDraft = Omit<StrategySpec, "contracts" | "maxEntryCostCents" | "cooldownMinutes" | "agent" | RuleField> & {
  contracts: string;
  maxEntryCostCents: string;
  cooldownMinutes: string;
  entry: DraftGroup;
  exit: DraftGroup | null;
  agent: { brief: string; minEdgeCents: string } | null;
};
export type DraftGroup = Omit<RuleGroup, "conditions"> & { conditions: (Omit<Condition, "value"> & { value: string })[] };

export function toDraft(strategy: StrategySpec): StrategyDraft {
  const draftGroup = (group: RuleGroup): DraftGroup => ({
    match: group.match,
    conditions: group.conditions.map((condition) => ({ ...condition, value: String(condition.value) })),
  });
  return {
    ...strategy,
    contracts: String(strategy.contracts),
    maxEntryCostCents: String(strategy.maxEntryCostCents),
    cooldownMinutes: String(strategy.cooldownMinutes),
    entry: draftGroup(strategy.entry),
    exit: strategy.exit ? draftGroup(strategy.exit) : null,
    agent: strategy.agent
      ? { brief: strategy.agent.brief, minEdgeCents: String(strategy.agent.minEdgeCents) }
      : null,
  };
}

export function parseDraft(draft: StrategyDraft) {
  const number = (value: string) => value.trim() ? Number(value) : NaN;
  const group = (rules: DraftGroup) => ({
    match: rules.match,
    conditions: rules.conditions.map((condition) => ({ ...condition, value: number(condition.value) })),
  });
  const agentDraft = draft.agent;
  const agent = agentDraft && typeof agentDraft.brief === "string"
    ? { brief: agentDraft.brief.trim(), minEdgeCents: number(String(agentDraft.minEdgeCents ?? "")) }
    : null;
  return strategySpec.safeParse({
    ...draft,
    name: draft.name.trim(),
    description: draft.description.trim(),
    contracts: number(draft.contracts),
    maxEntryCostCents: number(draft.maxEntryCostCents),
    cooldownMinutes: number(draft.cooldownMinutes),
    entry: group(draft.entry),
    exit: draft.exit ? group(draft.exit) : null,
    agent,
  });
}

const proposalShape = z.strictObject({
  result: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("proposal"), strategy: strategyShape, explanation: z.string() }),
    z.strictObject({ type: z.literal("clarification"), question: z.string(), options: z.array(z.string()) }),
  ]),
});
export const proposalOutput = proposalShape;

export const proposalRequest = z.strictObject({
  prompt: z.string().trim().min(1).max(2_000),
  currentStrategy: strategySpec.nullable().optional(),
  feedback: z.string().trim().min(1).max(600).optional(),
  kalshi: z.strictObject({ currentTarget: kalshiTarget.nullable(), nameChat: z.literal(true).optional() }).optional(),
});

type GeneratedProposal = z.infer<typeof proposalOutput>["result"];
export type Proposal = (Exclude<GeneratedProposal, { type: "proposal" }> |
  (Extract<GeneratedProposal, { type: "proposal" }> & { kalshiTarget?: KalshiTarget; kalshiIssue?: string }))
  & { chatTitle?: string };
export type ProposalRequest = z.infer<typeof proposalRequest>;

export function sideLabel(side: StrategySide) {
  if (side === "yes") return "Yes";
  if (side === "no") return "No";
  return "Higher";
}

export function conditionLabel(condition: Condition | DraftGroup["conditions"][number]) {
  const { label, unit } = signalInfo[condition.signal];
  return `${label} ${operatorLabels[condition.operator]} ${condition.value === "" ? "—" : condition.value}${unit === "¢" ? unit : ` ${unit}`}`
    .replace("—¢", "—");
}

export function strategyFields(strategy: StrategySpec) {
  return describeDraft(toDraft(strategy));
}

function describeDraft(draft: StrategyDraft) {
  const describe = (group: DraftGroup | null, empty: string) => group
    ? `Match ${group.match} · ${group.conditions.map(conditionLabel).join(" · ")}`
    : empty;
  return [
    { label: "Name", value: draft.name },
    { label: "Description", value: draft.description },
    { label: "Side", value: draft.side.toUpperCase() },
    { label: "Contracts per entry", value: draft.contracts },
    { label: "Maximum entry cost (¢)", value: draft.maxEntryCostCents },
    { label: "Re-entry cooldown (min)", value: draft.cooldownMinutes },
    { label: "Entry rules", value: describe(draft.entry, "") },
    { label: "Exit rules", value: describe(draft.exit, "Hold to settlement") },
    { label: "Agent", value: draft.agent ? `On · ${draft.agent.minEdgeCents}¢ edge · ${draft.agent.brief || "—"}` : "Price rules" },
  ];
}

export function strategyChanges(before: StrategyDraft, after: StrategySpec) {
  const draftFields = describeDraft(before);
  return strategyFields(after).flatMap(({ label, value }, index) =>
    draftFields[index].value === value ? [] : [{ label, before: draftFields[index].value, after: value }]);
}
