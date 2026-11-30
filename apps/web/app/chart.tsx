"use client";

import { useEffect, useRef } from "react";
import { dollarUnits, type EquityPoint } from "@diskari/core";

export function EquityChart({ points, compact = false }: { points: EquityPoint[]; compact?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context || points.length < 2) return;
    const node = element;
    const ctx = context;
    const first = points[0];
    const last = points.at(-1)!;
    const values = points.map((point) => (point.equity - first.equity) / dollarUnits);
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    const spread = max - min;
    const padding = spread ? Math.max(spread * 0.13, 0.1) : 0.5;
    const bottomValue = min - padding;
    const topValue = max + padding;

    function draw() {
      const width = node.clientWidth;
      const height = node.clientHeight;
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      node.width = Math.round(width * ratio);
      node.height = Math.round(height * ratio);
      ctx.scale(ratio, ratio);
      const left = 2;
      const top = 11;
      const right = width - 43;
      const bottom = height - 25;
      const x = (time: number) => left + (time - first.time) / (last.time - first.time || 1) * (right - left);
      const y = (value: number) => top + (topValue - value) / (topValue - bottomValue) * (bottom - top);
      ctx.font = '10px "Inter Variable", sans-serif';
      ctx.fillStyle = "#83909e";
      ctx.strokeStyle = "rgba(158, 183, 194, 0.16)";
      ctx.setLineDash([3, 4]);
      for (let row = 0; row < 4; row++) {
        const axisY = top + row * (bottom - top) / 3;
        const value = topValue - row * (topValue - bottomValue) / 3;
        ctx.beginPath();
        ctx.moveTo(left, axisY);
        ctx.lineTo(right, axisY);
        ctx.stroke();
        ctx.fillText(`${value < 0 ? "−" : ""}$${Math.abs(value).toFixed(spread < 5 ? 1 : 0)}`, right + 7, axisY + 3);
      }
      ctx.setLineDash([]);
      const path = new Path2D();
      path.moveTo(x(first.time), y(values[0]));
      points.slice(1).forEach((point, index) => path.lineTo(x(point.time), y(values[index + 1])));
      const area = new Path2D(path);
      area.lineTo(right, bottom);
      area.lineTo(left, bottom);
      area.closePath();
      const gradient = ctx.createLinearGradient(0, top, 0, bottom);
      gradient.addColorStop(0, "rgba(89, 230, 177, 0.24)");
      gradient.addColorStop(1, "rgba(89, 230, 177, 0.01)");
      ctx.fillStyle = gradient;
      ctx.fill(area);
      ctx.strokeStyle = "#5de6b3";
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke(path);
      ctx.beginPath();
      ctx.arc(right, y(values.at(-1)!), 3.2, 0, Math.PI * 2);
      ctx.fillStyle = "#80edc7";
      ctx.fill();

      const duration = last.time - first.time;
      const format = new Intl.DateTimeFormat("en-US", {
        timeZone: "UTC",
        ...(duration >= 24 * 60 * 60 * 1_000 ? { month: "short", day: "numeric" } : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
      });
      ctx.fillStyle = "#83909e";
      const labels = compact ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1];
      for (const position of labels) {
        ctx.textAlign = position === 0 ? "left" : position === 1 ? "right" : "center";
        ctx.fillText(format.format(first.time + duration * position), left + (right - left) * position, height - 5);
      }
    }
    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(node);
    void document.fonts.ready.then(() => { if (node.isConnected) draw(); });
    return () => resize.disconnect();
  }, [compact, points]);

  const change = points.length ? (points.at(-1)!.equity - points[0].equity) / dollarUnits : 0;
  return <canvas ref={canvas} className={compact ? "equity-chart compact" : "equity-chart"} role="img"
    aria-label={`Equity curve with a simulated change of ${change.toFixed(2)} dollars`} />;
}
