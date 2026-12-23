import { linePoints, toPath, trend } from "./geometry";
import type { SeriesPoint } from "@/lib/marketTypes";

const INK = { up: "var(--chart-up)", down: "var(--chart-down)", flat: "var(--chart-line)" };

/**
 * A price at a glance: the recent closes, green when they end higher than they
 * began and red when lower, finishing on the yolk dot that marks "now"
 * everywhere in Bacon. Decorative; the row it sits in carries the price as text.
 */
export function Sparkline({ points, width = 76, height = 34, days = 64 }: {
  points: SeriesPoint[] | number[];
  width?: number;
  height?: number;
  /** How many recent closes to draw; three months, like the chart's default. */
  days?: number;
}) {
  const values = (points.slice(-days) as (SeriesPoint | number)[]).map((p) => (typeof p === "number" ? p : p.c));
  if (values.length < 2) return <span style={{ display: "inline-block", width, height }} aria-hidden="true" />;
  const pts = linePoints(values, width, height, 5);
  const end = pts[pts.length - 1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" style={{ flexShrink: 0, overflow: "visible" }}>
      <path d={toPath(pts)} fill="none" stroke={INK[trend(values)]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={end.x} cy={end.y} r={3.6} fill="var(--yolk)" stroke="var(--chart-line)" strokeWidth={1.5} />
    </svg>
  );
}
