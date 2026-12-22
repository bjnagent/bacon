import { indexAt, linePoints, toPath } from "./geometry";
import type { SeriesPoint } from "@/lib/marketTypes";

/**
 * A price at a glance: the recent closes, ending in the yolk dot that marks
 * "now" everywhere in Bacon. `from` adds a small tick on the day an idea was
 * flagged. Decorative — the row it sits in carries the price as text.
 */
export function Sparkline({ points, width = 76, height = 34, from, days = 64 }: {
  points: SeriesPoint[] | number[];
  width?: number;
  height?: number;
  from?: string | null;
  /** How many recent closes to draw; three months, like the chart's default. */
  days?: number;
}) {
  const dated = points.length > 0 && typeof points[0] === "object";
  const recent = points.slice(-days) as SeriesPoint[] | number[];
  const values = dated ? (recent as SeriesPoint[]).map((p) => p.c) : (recent as number[]);
  if (values.length < 2) return <span style={{ display: "inline-block", width, height }} aria-hidden="true" />;
  const pts = linePoints(values, width, height, 4);
  const end = pts[pts.length - 1];
  const fi = dated && from ? indexAt(recent as SeriesPoint[], from) : -1;
  const flag = fi >= 0 && fi < pts.length - 2 ? pts[fi] : null;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" style={{ flexShrink: 0, overflow: "visible" }}>
      {flag && <line x1={flag.x} x2={flag.x} y1={1} y2={height - 1} stroke="var(--chart-mark)" strokeWidth={1} />}
      <path d={toPath(pts)} fill="none" stroke="var(--chart-line)" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={end.x} cy={end.y} r={3.2} fill="var(--yolk)" stroke="var(--chart-line)" strokeWidth={1.3} />
    </svg>
  );
}
