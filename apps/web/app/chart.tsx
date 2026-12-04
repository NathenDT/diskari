import { dollarUnits, formatMoney, type EquityPoint } from "@diskari/core";
import type { PaperReturnChartData } from "@diskari/workspace";

function LinePlot({ points, grid, zero }: { points: (readonly [number, number])[]; grid: number[]; zero: number }) {
  const [firstX] = points[0];
  const [lastX, lastY] = points[points.length - 1];
  const trace = points.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(" ");
  return <div className="equity-plot" aria-hidden="true">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
      {grid.map((y) => <line key={y} className="equity-grid-line"
        x1="0" x2="100" y1={y} y2={y} vectorEffect="non-scaling-stroke" />)}
      <line className="equity-zero" x1="0" x2="100" y1={zero} y2={zero} vectorEffect="non-scaling-stroke" />
      <polygon className="equity-area" points={`${trace} ${lastX},100 ${firstX},100`} />
      <polyline className="equity-trace" points={trace} vectorEffect="non-scaling-stroke" />
    </svg>
    <span className="equity-end" style={{ left: `${lastX}%`, top: `${lastY}%` }} />
  </div>;
}

export function PaperReturnChart({ chart }: { chart: PaperReturnChartData }) {
  return <div className="paper-return">
    <div className="paper-return-heading"><h3>Return over time</h3><strong>{chart.latest}</strong></div>
    <div className="equity-chart compact paper-return-chart" role="img" aria-label={`Paper return over time, latest ${chart.latest}`}>
      <LinePlot points={chart.points} grid={[0, 100]} zero={50} />
      <div className="equity-values" aria-hidden="true">{chart.ticks.map((label) => <span key={label}>{label}</span>)}</div>
      <div className="paper-return-times" aria-hidden="true">{chart.times.map((label, index) => <span key={index}>{label}</span>)}</div>
    </div>
  </div>;
}

export function EquityChart({ points, compact = false }: { points: EquityPoint[]; compact?: boolean }) {
  if (points.length === 0) return null;

  const first = points[0];
  const last = points.at(-1)!;
  const duration = last.time - first.time;
  const values = points.map((point) => (point.equity - first.equity) / dollarUnits);
  const minimum = values.reduce((lowest, value) => Math.min(lowest, value), 0);
  const maximum = values.reduce((highest, value) => Math.max(highest, value), 0);
  const spread = maximum - minimum;
  const padding = spread ? Math.max(spread * 0.13, 0.1) : 0.5;
  const bottom = minimum - padding;
  const top = maximum + padding;
  const chartY = (value: number) => (top - value) / (top - bottom) * 100;
  const plot = points.map((point, index) => [
    (point.time - first.time) / (duration || 1) * 100,
    chartY(values[index]),
  ] as const);
  const money = new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD",
    minimumFractionDigits: spread < 5 ? 2 : 0,
    maximumFractionDigits: spread < 5 ? 2 : 0,
  });
  const tickLabels = [0, 1 / 3, 2 / 3, 1].map((step) => money.format(top - step * (top - bottom)).replace("-", "−"));
  const timeFormat = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    ...(duration >= 24 * 60 * 60 * 1_000 ? { month: "short", day: "numeric" } : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  });

  return <div className={compact ? "equity-chart compact" : "equity-chart"} role="img"
    aria-label={`Equity curve with a simulated change of ${formatMoney(last.equity - first.equity)}`}>
    <LinePlot points={plot} grid={[0, 100 / 3, 200 / 3, 100]} zero={chartY(0)} />
    <div className="equity-values" aria-hidden="true">{tickLabels.map((label, index) => <span key={index}>{label}</span>)}</div>
    <div className="equity-times" aria-hidden="true">
      {[0, .25, .5, .75, 1].map((step) => <span key={step}>{timeFormat.format(first.time + duration * step)}</span>)}
    </div>
    <span className="equity-zone" aria-hidden="true">UTC</span>
  </div>;
}
