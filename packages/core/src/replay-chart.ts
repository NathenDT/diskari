import { dollarUnits, formatMoney } from "./market";
import type { EquityPoint, ReplayOptions } from "./replay";

type ReplayChartSeries = Pick<ReplayOptions, "from" | "to" | "cash"> & { points: readonly EquityPoint[] };

function tickStep(span: number) {
  const target = span / 4;
  const unit = Math.max(1, 10 ** Math.floor(Math.log10(target)));
  return ([1, 2, 5, 10].find((factor) => factor * unit >= target) ?? 10) * unit;
}

export function replayCharts(series: readonly ReplayChartSeries[]) {
  if (!series.length) return [];

  let from = Infinity;
  let to = -Infinity;
  let low = 0;
  let high = 0;
  for (const run of series) {
    from = Math.min(from, run.from);
    to = Math.max(to, run.to);
    for (const point of run.points) {
      const change = point.equity - run.cash;
      low = Math.min(low, change);
      high = Math.max(high, change);
    }
  }
  if (low === high) {
    low = -dollarUnits / 2;
    high = dollarUnits / 2;
  }

  const step = tickStep(high - low);
  const first = Math.min(-1, Math.floor(low / step));
  const last = Math.max(1, Math.ceil(high / step));
  const bottom = (first - 0.25) * step;
  const top = (last + 0.25) * step;
  const y = (change: number) => 100 * (top - change) / (top - bottom);
  const values = Array.from({ length: last - first + 1 }, (_, i) => {
    const value = (last - i) * step;
    return {
      value,
      position: y(value),
      label: value === 0 ? "$0" : formatMoney(value, true).replace(/\.00$/, ""),
    };
  });

  const duration = Math.max(1, to - from);
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    ...(duration >= 86_400_000
      ? { month: "short", day: "numeric" }
      : { hour: "2-digit", minute: "2-digit", ...(duration < 120_000 ? { second: "2-digit" } : {}), hourCycle: "h23" }),
  });
  const times = [from, from + (to - from) / 2, to].map((value) => time.format(value));
  const timeRange = times[0] === times[2] ? times[0] : `${times[0]} to ${times[2]}`;
  if (times[0] === times[1] || times[1] === times[2]) times.splice(1, 1);
  if (times[0] === times[1]) times.pop();
  return series.map(({ cash, points }) => {
    const end = (points.at(-1)?.equity ?? cash) - cash;
    return {
      values, times, zero: y(0),
      label: `Simulated P&L over time, ${timeRange} UTC. Ending change ${formatMoney(end, true)}`,
      points: points.map(({ time: observed, equity }) => [100 * (observed - from) / duration, y(equity - cash)] as const),
    };
  });
}

export type ReplayChartData = ReturnType<typeof replayCharts>[number];

/** Limit native chart segments while retaining extrema and endpoints. */
export function sampleReplayChart(points: ReplayChartData["points"]) {
  const bucketSize = Math.ceil((points.length - 2) / 48);
  if (bucketSize <= 2) return points;
  const sampled = [points[0]];
  for (let start = 1; start < points.length - 1; start += bucketSize) {
    let low = start;
    let high = start;
    for (let i = start + 1; i < Math.min(start + bucketSize, points.length - 1); i++) {
      if (points[i][1] < points[low][1]) low = i;
      if (points[i][1] > points[high][1]) high = i;
    }
    sampled.push(points[Math.min(low, high)]);
    if (low !== high) sampled.push(points[Math.max(low, high)]);
  }
  sampled.push(points[points.length - 1]);
  return sampled;
}
