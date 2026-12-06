import { z } from "zod";

export const trialDays = 7;
const dayMs = 24 * 60 * 60 * 1000;
export const planChoiceSchema = z.enum(["trial", "five_bots", "ten_bots"]);
export type PlanChoice = z.infer<typeof planChoiceSchema>;

export const plans = [
  { id: "trial", name: "Free trial", price: 0, deployedBots: 1, agent: false },
  { id: "five_bots", name: "5-bot plan", price: 15, deployedBots: 5, agent: false },
  { id: "ten_bots", name: "10-bot plan", price: 25, deployedBots: 10, agent: true },
] as const satisfies readonly { id: PlanChoice; name: string; price: number; deployedBots: number; agent: boolean }[];

export function planFeatures(plan: (typeof plans)[number]) {
  return [
    `${plan.deployedBots} deployed ${plan.deployedBots === 1 ? "bot" : "bots"}`,
    "All replay features",
    `Community access for ${trialDays} days`,
    ...(plan.agent ? ["An agent analyzes inputs and helps decide which action your bot takes"] : []),
  ];
}

const timestamp = z.iso.datetime({ offset: true });
export const accountPlanSchema = z.object({
  role: z.enum(["admin", "member"]),
  trialStartedAt: timestamp.nullable(),
  trialEndsAt: timestamp.nullable(),
  requestedPlan: z.enum(["five_bots", "ten_bots"]).nullable(),
  checkedAt: timestamp,
});
export type AccountPlan = z.infer<typeof accountPlanSchema>;

export function trialTimeRemaining(plan: AccountPlan) {
  return plan.trialEndsAt ? Math.max(0, Date.parse(plan.trialEndsAt) - Date.parse(plan.checkedAt)) : 0;
}

export function workspaceAccess(plan: AccountPlan) {
  return plan.role === "admin" || trialTimeRemaining(plan) > 0;
}

export function trialStatus(plan: AccountPlan) {
  if (plan.role === "admin") return "Admin";
  const days = Math.ceil(trialTimeRemaining(plan) / dayMs);
  return days > 0 ? `Free trial · ${days} ${days === 1 ? "day" : "days"} left` : "Free trial ended";
}

export function trialEndLabel(plan: AccountPlan) {
  if (!plan.trialEndsAt) return "";
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })
    .format(new Date(plan.trialEndsAt)) + " UTC";
}
