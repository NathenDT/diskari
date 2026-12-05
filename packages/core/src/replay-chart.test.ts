import { describe, expect, it } from "vitest";
import { replayCharts, sampleReplayChart } from "./replay-chart";

const from = Date.UTC(2025, 2, 19, 18);
const to = from + 3_600_000;
const cash = 10_000_000;
const series = (changes: number[]) => ({
  from, to, cash,
  points: changes.map((change, index) => ({ time: from + (to - from) * index / (changes.length - 1), equity: cash + change })),
});

describe("historical replay charts", () => {
  it.each([[0, 0, 0], [0, -34, -70], [0, -100, 20_000]])("labels zero and scales the series %j", (...changes) => {
    const [chart] = replayCharts([series(changes)]);
    expect(chart.values.find(({ label }) => label === "$0")?.position).toBe(chart.zero);
    expect(chart.points.map(([x]) => x)).toEqual([0, 50, 100]);
    expect(chart.points[0][1]).toBe(chart.zero);
    expect(chart.points.every(([, y]) => y > 0 && y < 100)).toBe(true);
    expect(chart.times).toEqual(["18:00", "18:30", "19:00"]);
  });

  it("uses the same scale for comparison charts", () => {
    const [first, second] = replayCharts([series([0, 10_000]), series([0, -1_000_000])]);
    expect(first.values).toEqual(second.values);
    expect(first.zero).toBe(second.zero);
    expect(first.times).toEqual(second.times);
    expect(first.points[1][1]).toBeLessThan(second.points[1][1]);
  });

  it("keeps endpoints and price spikes while reducing native chart segments", () => {
    const points = Array.from({ length: 1000 }, (_, i) => [i / 10, i === 500 ? 100 : i === 501 ? 0 : 50] as const);
    const sampled = sampleReplayChart(points);
    expect(sampled.length).toBeLessThanOrEqual(98);
    expect(sampled).toContain(points[500]);
    expect(sampled).toContain(points[501]);
    expect(sampled[0]).toBe(points[0]);
    expect(sampled.at(-1)).toBe(points.at(-1));
  });
});
