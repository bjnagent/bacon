import { useId } from "react";
import { linePoints, toPath, trend } from "./geometry";
import type { SeriesPoint } from "@/lib/marketTypes";
import s from "./AreaPicture.module.css";

/**
 * The price as a picture: a line over a soft fill, edge to edge, for the face of
 * a card. It has no axis and no hover because it isn't there to be read off; the
 * price is printed above it and the real chart is one tap away.
 *
 * Drawn in a stretched box so it fills any width without measuring, which also
 * lets the server render it (the landing page uses it).
 */
export function AreaPicture({ points, height = 104, days = 64, tone, label }: {
  points: SeriesPoint[] | number[];
  height?: number;
  days?: number;
  /** "ink" on a coloured ground, where red and green would fight it. */
  tone?: "ink";
  /** Say what it shows, when nothing beside it does. */
  label?: string;
}) {
  const id = useId();
  const values = (points.slice(-days) as (SeriesPoint | number)[]).map((p) => (typeof p === "number" ? p : p.c));
  if (values.length < 2) return null;
  const pts = linePoints(values, 100, 100, 0).map((p) => ({ x: p.x * 0.955, y: 9 + p.y * 0.68 }));
  const end = pts[pts.length - 1];
  const line = toPath(pts);
  const dir = trend(values);
  const ink = tone === "ink" ? "currentColor" : dir === "up" ? "var(--chart-up)" : dir === "down" ? "var(--chart-down)" : "var(--chart-line)";
  return (
    <div className={s.box} style={{ height }} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={s.svg}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={ink} stopOpacity={tone === "ink" ? 0.16 : 0.24} />
            <stop offset="1" stopColor={ink} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${line}L${end.x.toFixed(1)} 100L0 100Z`} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke={ink} strokeWidth={2.6} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className={s.now} data-ink={tone === "ink" || undefined} style={{ left: `${end.x}%`, top: `${end.y}%` }} />
    </div>
  );
}
