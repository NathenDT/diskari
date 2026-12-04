import type { PaperReturnSnapshot } from "./feed";

function returnPercent(value: number) {
  return `${value.toFixed(5).replace(/(\.\d{2}\d*?)0+$/, "$1")}%`;
}

export function paperReturnPercent(value: number) {
  const rounded = Number(Number(value).toFixed(5));
  return `${rounded > 0 ? "+" : ""}${returnPercent(rounded)}`;
}

export function paperReturnChart(activity: { observed_at: string; return_percent: number; sequence: number }[]) {
  const samples = activity.map((entry) => ({ time: Date.parse(entry.observed_at), value: Number(entry.return_percent), sequence: entry.sequence }))
    .filter(({ time, value }) => Number.isFinite(time) && Number.isFinite(value))
    .sort((left, right) => left.time - right.time || left.sequence - right.sequence);
  const last = samples.at(-1);
  if (!last) return null;

  const start = samples[0].time;
  const elapsed = last.time - start;
  const peak = samples.reduce((maximum, sample) => Math.max(maximum, Math.abs(sample.value)), 0);
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(peak, 0.00001)));
  const edge = peak ? Math.ceil(peak * 1.15 / magnitude) * magnitude : 0.01;
  const firstDate = new Date(start);
  const lastDate = new Date(last.time);
  const acrossDates = firstDate.toDateString() !== lastDate.toDateString();
  const timeFormat = new Intl.DateTimeFormat(undefined, {
    ...(acrossDates ? { month: "short", day: "numeric" } : {}),
    hour: "numeric", minute: "2-digit", ...(elapsed < 5 * 60_000 ? { second: "2-digit" } : {}),
  });
  return {
    points: samples.map(({ time, value }) => [elapsed ? (time - start) / elapsed * 100 : 50, 50 - value / edge * 50] as const),
    ticks: [edge, 0, -edge].map(returnPercent),
    times: (elapsed ? [firstDate, lastDate] : [firstDate]).map((date) => timeFormat.format(date)),
    latest: paperReturnPercent(last.value),
  };
}

export function snapshotReturnChart(snapshot: PaperReturnSnapshot) {
  return paperReturnChart(snapshot.points.map(([observed_at, return_percent, sequence]) => ({
    observed_at, return_percent, sequence,
  })));
}

export type PaperReturnChartData = NonNullable<ReturnType<typeof paperReturnChart>>;
