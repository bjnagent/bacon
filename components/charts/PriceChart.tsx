"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { closeAt, formatMove, formatPrice, movePct, type PriceSeries } from "@/lib/marketTypes";
import { conePath, indexAt, niceTicks, toPath, trend } from "./geometry";
import s from "./PriceChart.module.css";

export type ChartRange = "1M" | "3M" | "6M";
const SESSIONS: Record<ChartRange, number> = { "1M": 22, "3M": 64, "6M": 130 };

const shortDate = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

export interface ChartMark { date: string; label: string }

/**
 * The price chart. History as a line in the colour of where it went over the
 * range on screen, the yolk dot on the latest price, and the cone after it: the
 * range this name usually covers in a month on its own volatility. The cone is a
 * yardstick, not a forecast, and the caption says so.
 *
 * Marks (the day an idea was flagged, past calls) are vertical rules. Dragging
 * or hovering reads off any day; vertical page scrolling still works on touch.
 */
export function PriceChart({ series, marks = [], height = 230, range: initial = "3M", ranges = true, cone = true, caption = true }: {
  series: PriceSeries;
  marks?: ChartMark[];
  height?: number;
  range?: ChartRange;
  ranges?: boolean;
  cone?: boolean;
  caption?: boolean;
}) {
  const fill = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [range, setRange] = useState<ChartRange>(initial);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { unit, decimals } = series;
  const price = useCallback((n: number) => formatPrice(n, unit, Math.abs(n) >= 1000 && unit === "$" ? 0 : decimals), [unit, decimals]);

  const usual = cone ? series.usual : null;
  const g = useMemo(() => {
    const pts = series.points.slice(-SESSIONS[range]);
    if (width < 40 || pts.length < 2) return null;
    const top = 20, bottom = 22, axis = 52;
    const plotW = width - axis;
    const coneW = usual ? Math.min(Math.max(plotW * 0.17, 46), 120) : 8;
    const lineW = plotW - coneW;
    const values = pts.map((p) => p.c);
    const lo = Math.min(...values, usual?.lo ?? Infinity), hi = Math.max(...values, usual?.hi ?? -Infinity);
    const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.02 || 1;
    const y = (v: number) => top + (1 - (v - (lo - pad)) / (hi - lo + 2 * pad)) * (height - top - bottom);
    const x = (i: number) => 2 + (i / (pts.length - 1)) * (lineW - 2);
    const line = pts.map((p, i) => ({ x: x(i), y: y(p.c) }));
    const end = line[line.length - 1];
    const right = end.x + coneW - 6;
    return {
      pts, line, end, right, plotW, y, x, top, bottom, dir: trend(values),
      ticks: niceTicks(lo, hi),
      cone: usual ? { d: conePath(end, right - end.x, y(usual.hi), y(usual.lo)) } : null,
    };
  }, [series.points, range, width, height, usual]);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!g) return;
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const i = Math.round(((px - 2) / (g.end.x - 2)) * (g.pts.length - 1));
    setHover(Math.min(Math.max(i, 0), g.pts.length - 1));
  };

  const first = marks[0];
  const base = first ? closeAt(series.points, first.date) : null;
  const since = base ? movePct(base.c, series.last) : null;
  const label = [
    `${series.label}: ${price(series.last)}`,
    since != null && first ? `${formatMove(since)} since ${shortDate(first.date)}` : null,
    usual ? `usual range over the next month ${price(usual.lo)} to ${price(usual.hi)}` : null,
  ].filter(Boolean).join(", ");

  const ink = g?.dir === "up" ? "var(--chart-up)" : g?.dir === "down" ? "var(--chart-down)" : "var(--chart-line)";
  const h = g && hover != null ? { p: g.pts[hover], at: g.line[hover] } : null;

  return (
    <figure className={s.root}>
      <div ref={box} className={s.box} style={{ height }}>
        {g && (
          <svg
            width={width} height={height} role="img" aria-label={label} className={s.svg}
            onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} onPointerUp={(e) => { if (e.pointerType !== "mouse") setHover(null); }} onPointerCancel={() => setHover(null)}
          >
            <defs>
              <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={ink} stopOpacity="0.2" />
                <stop offset="1" stopColor={ink} stopOpacity="0" />
              </linearGradient>
            </defs>
            {g.ticks.map((t) => (
              <g key={t}>
                <line x1={0} x2={g.plotW} y1={g.y(t)} y2={g.y(t)} stroke="var(--chart-grid)" />
                <text x={width} y={g.y(t) + 4} textAnchor="end" className={s.tick}>{price(t)}</text>
              </g>
            ))}
            {g.cone && (
              <path d={g.cone.d} fill="var(--chart-cone)" />
            )}
            {marks.map((m) => {
              const i = indexAt(g.pts, m.date);
              if (i < 0) return null;
              const x = g.x(i);
              const flip = x < 110;
              return (
                <g key={m.date + m.label}>
                  <line x1={x} x2={x} y1={g.top - 2} y2={height - g.bottom} stroke="var(--chart-mark)" />
                  <text x={flip ? x : x + 1} y={12} textAnchor={flip ? "start" : "end"} className={s.mark}>{m.label}</text>
                </g>
              );
            })}
            <path d={`${toPath(g.line)}L${g.end.x.toFixed(1)} ${height - g.bottom}L${g.line[0].x.toFixed(1)} ${height - g.bottom}Z`} fill={`url(#${fill})`} />
            <path d={toPath(g.line)} fill="none" stroke={ink} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
            <circle cx={g.end.x} cy={g.end.y} r={6} fill="var(--yolk)" stroke="var(--chart-line)" strokeWidth={2.2} />
            <text x={0} y={height - 5} className={s.tick}>{shortDate(g.pts[0].d)}</text>
            <text x={g.end.x} y={height - 5} textAnchor="end" className={s.tick}>{shortDate(g.pts[g.pts.length - 1].d)}</text>
            {h && (
              <g pointerEvents="none">
                <line x1={h.at.x} x2={h.at.x} y1={g.top - 2} y2={height - g.bottom} stroke="var(--chart-line)" />
                <circle cx={h.at.x} cy={h.at.y} r={4} fill="var(--surface)" stroke="var(--chart-line)" strokeWidth={2} />
              </g>
            )}
          </svg>
        )}
        {h && g && (
          <div className={s.read} style={h.at.x > g.plotW / 2 ? { right: width - h.at.x + 10 } : { left: h.at.x + 10 }}>
            <strong>{price(h.p.c)}</strong> {shortDate(h.p.d)}
          </div>
        )}
      </div>
      {(ranges || (caption && usual)) && (
        <div className={s.foot}>
          {ranges && (
            <div className={s.ranges} role="group" aria-label="Chart range">
              {(Object.keys(SESSIONS) as ChartRange[]).map((r) => (
                <button key={r} type="button" aria-pressed={range === r} className={s.range} onClick={() => { setRange(r); setHover(null); }}>{r}</button>
              ))}
            </div>
          )}
          {caption && usual && (
            <figcaption className={s.caption}>
              Grey: its usual range over a month, {price(usual.lo)} to {price(usual.hi)}. Based on past swings, not a forecast.
            </figcaption>
          )}
        </div>
      )}
    </figure>
  );
}
