import { describe, expect, it } from "vitest";
import { advancePaperTrading, decideAgent, newStrategy, startPaperTrading, strategyChanges, strategySpec, toDraft } from "./index";
import type { AgentForecast } from "./agent";
import type { Quote } from "./market";

const quote = (yesBid: number, yesAsk: number, time = 1_000): Quote => ({ time, yesBid, yesAsk, volume: 1 });
const read = (probabilityYes: number, conviction = 8): AgentForecast => ({
  probabilityYes, conviction, rationale: "The release still points to yes.",
});
const agentStrategy = {
  ...newStrategy,
  side: "yes" as const,
  agent: { brief: "Weigh the scheduled release.", minEdgeCents: 8 },
  exit: { match: "all" as const, conditions: [{ signal: "midpoint" as const, operator: "gte" as const, value: 99 }] },
};

describe("agent decisions", () => {
  it("accepts a saved price-rule strategy that has no agent field", () => {
    const { agent, ...legacy } = newStrategy;
    expect(agent).toBeNull();
    const parsed = strategySpec.safeParse(legacy);
    expect(parsed.success && parsed.data.agent).toBeNull();
    expect(toDraft(parsed.success ? parsed.data : newStrategy).agent).toBeNull();
  });

  it("rejects an empty brief and an edge outside 1 to 40 cents", () => {
    expect(strategySpec.safeParse({ ...agentStrategy, agent: { brief: "  ", minEdgeCents: 8 } }).success).toBe(false);
    expect(strategySpec.safeParse({ ...agentStrategy, agent: { brief: "Weigh the print.", minEdgeCents: 0 } }).success).toBe(false);
    const trimmed = strategySpec.safeParse({ ...agentStrategy, agent: { brief: "  Weigh the print.  ", minEdgeCents: 8 } });
    expect(trimmed.success && trimmed.data.agent).toEqual({ brief: "Weigh the print.", minEdgeCents: 8 });
    expect(strategyChanges(toDraft(newStrategy), trimmed.success ? trimmed.data : newStrategy)).toContainEqual({
      label: "Agent", before: "Price rules", after: "On · 8¢ edge · Weigh the print.",
    });
  });

  it("buys only the allowed side when the estimate clears the edge", () => {
    const flat = { position: null, midpoint: 40 };
    expect(decideAgent(agentStrategy, read(60), flat.midpoint, flat.position)).toEqual({ kind: "enter", side: "yes" });
    expect(decideAgent(agentStrategy, read(44), flat.midpoint, flat.position)).toEqual({ kind: "hold" });
    expect(decideAgent(agentStrategy, read(70, 5), flat.midpoint, flat.position)).toEqual({ kind: "hold" });
    expect(decideAgent({ ...agentStrategy, side: "no" }, read(20), flat.midpoint, flat.position)).toEqual({ kind: "enter", side: "no" });
    expect(decideAgent({ ...agentStrategy, side: "no" }, read(70), flat.midpoint, flat.position)).toEqual({ kind: "hold" });
    expect(decideAgent({ ...agentStrategy, side: "higher" }, read(20), flat.midpoint, flat.position)).toEqual({ kind: "enter", side: "no" });
  });

  it("closes a supported exit when the estimate no longer clears, and holds to settlement otherwise", () => {
    expect(decideAgent(agentStrategy, read(44), 40, "yes")).toEqual({ kind: "exit" });
    expect(decideAgent(agentStrategy, read(60), 40, "yes")).toEqual({ kind: "hold" });
    expect(decideAgent({ ...agentStrategy, exit: null }, read(44), 40, "yes")).toEqual({ kind: "hold" });
  });

  it("fills from the agent read and leaves a price-rule match unused while that read says hold", () => {
    const book = quote(3900, 4100);
    const held = startPaperTrading(100_000);
    advancePaperTrading(held, agentStrategy, book, 1_000_000, 0, undefined, undefined, false, read(42));
    expect(held.pending).toBeNull();

    const ruled = startPaperTrading(100_000);
    advancePaperTrading(ruled, agentStrategy, book, 1_000_000, 0);
    expect(ruled.pending).toMatchObject({ kind: "entry", side: "yes" });

    const entering = startPaperTrading(100_000);
    advancePaperTrading(entering, agentStrategy, book, 1_000_000, 0, undefined, undefined, false, read(60));
    expect(entering.pending).toMatchObject({ kind: "entry", side: "yes", trigger: { rationale: read(60).rationale } });
    const filled = advancePaperTrading(entering, agentStrategy, quote(4000, 4200, 2_000), 1_000_000, 0, undefined, undefined, false, read(60));
    expect(filled).toMatchObject({ type: "entry", price: 4200, trigger: { rationale: read(60).rationale, conditions: [] } });
    expect(entering.position?.side).toBe("yes");
  });
});
