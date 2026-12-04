import { expect, it } from "vitest";
import { paperReturnChart, paperReturnPercent } from "./paper";

function sample(sequence: number, second: number, return_percent: number) {
  return { sequence, observed_at: new Date(second * 1_000).toISOString(), return_percent };
}

it("plots cumulative percentage returns in time order around the zero baseline", () => {
  const chart = paperReturnChart([sample(3, 40, 0.00021), sample(2, 10, 0), sample(1, 0, -0.00015)])!;
  expect(chart.latest).toBe("+0.00021%");
  expect(chart.ticks).toEqual(["0.0003%", "0.00%", "-0.0003%"]);
  expect(chart.points.map(([x]) => x)).toEqual([0, 25, 100]);
  expect(chart.points[0][1]).toBeGreaterThan(50);
  expect(chart.points[1][1]).toBe(50);
  expect(chart.points[2][1]).toBeLessThan(50);
});

it("labels a single observation and handles matching timestamps by sequence", () => {
  expect(paperReturnChart([])).toBeNull();
  expect(paperReturnChart([sample(1, 0, 0)])).toMatchObject({ latest: "0.00%", points: [[50, 50]] });
  expect(paperReturnChart([sample(2, 0, 0.25), sample(1, 0, 0)])?.latest).toBe("+0.25%");
  expect(paperReturnPercent(-0.00001)).toBe("-0.00001%");
});
