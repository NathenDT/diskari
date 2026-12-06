import { describe, expect, it } from "vitest";
import { agentAccess, trialStatus, workspaceAccess, type AccountPlan } from "./plans";

const checkedAt = "2025-03-19T19:00:00.000Z";
const plan = (patch: Partial<AccountPlan> = {}): AccountPlan => ({
  role: "member", trialStartedAt: null, trialEndsAt: null, requestedPlan: null, activePlan: null, checkedAt, ...patch,
});

describe("account plans", () => {
  it("keeps the agent on the 10-bot plan and on admin accounts", () => {
    expect(agentAccess(null)).toBe(false);
    expect(agentAccess(plan())).toBe(false);
    expect(agentAccess(plan({ requestedPlan: "ten_bots" }))).toBe(false);
    expect(agentAccess(plan({ activePlan: "five_bots" }))).toBe(false);
    expect(agentAccess(plan({ activePlan: "ten_bots" }))).toBe(true);
    expect(agentAccess(plan({ role: "admin" }))).toBe(true);
  });

  it("treats an active paid plan as workspace access and names it", () => {
    expect(workspaceAccess(plan({ activePlan: "five_bots" }))).toBe(true);
    expect(workspaceAccess(plan())).toBe(false);
    expect(trialStatus(plan({ activePlan: "ten_bots" }))).toBe("10-bot plan");
    expect(trialStatus(plan({ role: "admin", activePlan: "five_bots" }))).toBe("Admin");
  });
});
