"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { formatMove } from "@/lib/marketTypes";
import { actionLabel, count, fmtDay, gapOf, nameOf, type GradableCall } from "./recordModel";
import { byResult, markAt, swarmLayout, topBetween } from "./swarm";
import s from "./CallSwarm.module.css";

// The record in one picture: every settled call as a dot, placed by how far it
// finished ahead of or behind the S&P 500 over its own days. Filled dots went
// the way the call said, hollow ones didn't, and the newest wears the yolk ring.
// No red or green: a wrong call isn't a falling price.
//
// It reads on hover, tap and arrow keys. Everything it shows is also in the
// calls table on the same page, which is its text alternative.

const AXIS = 30;
const HEAD = 30;

export interface SwarmCall<T extends GradableCall> { key: string; call: T }

const points = (n: number) => `${Math.abs(n).toFixed(1)} ${Math.abs(n).toFixed(1) === "1.0" ? "point" : "points"}`;
const against = (gap: number) => (Math.abs(gap) < 0.05 ? "level with the S&P 500" : `${points(gap)} ${gap > 0 ? "ahead of" : "behind"} the S&P 500`);

export function CallSwarm<T extends GradableCall>({ calls, onOpen }: {
  /** Settled calls that have an S&P 500 comparison, in any order. */
  calls: SwarmCall<T>[];
  onOpen?: (key: string) => void;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  // On touch the first tap reads a dot and the second opens it; a mouse has
  // already read it by hovering.
  const readBefore = useRef(true);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Newest result last, so its dot lands on top of its pile.
  const rows = useMemo(() => calls
    .map((c) => ({ ...c, gap: gapOf(c.call) }))
    .filter((c): c is SwarmCall<T> & { gap: number } => c.gap != null)
    .sort((a, b) => a.call.horizonDate.localeCompare(b.call.horizonDate) || a.call.calledAt.localeCompare(b.call.calledAt)), [calls]);
  const w = width || 640;
  const l = useMemo(() => swarmLayout(rows, w, w < 520 ? 176 : 190), [rows, w]);
  const order = useMemo(() => byResult(l), [l]);
  if (!rows.length) return null;

  const base = HEAD + Math.max(l.tallest, 64);
  const height = base + AXIS;
  const zero = l.x(0);
  const newest = rows.length - 1;
  const newestMark = l.marks[newest];
  const ahead = rows.filter((r) => r.gap >= 0.05).length, behind = rows.filter((r) => r.gap <= -0.05).length;
  const middle = [...rows].sort((a, b) => a.gap - b.gap)[Math.floor((rows.length - 1) / 2)].gap;
  const wide = w >= 620;

  // The newest call names itself, above whatever is piled beneath the words.
  const tag = `Latest: ${nameOf(rows[newest].call).name}`;
  const half = tag.length * 3.4 + 6;
  const tagX = Math.min(Math.max(newestMark.x, half), w - half);
  const tagUp = Math.max(topBetween(l, tagX - half, tagX + half, rows[newest].key), newestMark.up + l.r) + 12;

  const find = (e: PointerEvent<SVGSVGElement> | MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return markAt(l, e.clientX - rect.left, base - (e.clientY - rect.top));
  };
  const onKey = (e: KeyboardEvent) => {
    const at = active == null ? -1 : order.indexOf(active);
    const to = e.key === "ArrowRight" ? Math.min(order.length - 1, at + 1)
      : e.key === "ArrowLeft" ? Math.max(0, at < 0 ? order.length - 1 : at - 1)
        : e.key === "Home" ? 0 : e.key === "End" ? order.length - 1 : null;
    if (to != null) { e.preventDefault(); setActive(order[to]); return; }
    if (e.key === "Escape") setActive(null);
    if ((e.key === "Enter" || e.key === " ") && active != null && onOpen) { e.preventDefault(); onOpen(rows[active].key); }
  };

  const on = active != null && active < rows.length ? { row: rows[active], mark: l.marks[active] } : null;
  const read = on && {
    title: `${nameOf(on.row.call).name}: ${actionLabel(on.row.call.action)}, ${fmtDay(on.row.call.calledAt)}`,
    moves: `${formatMove(on.row.call.actualPct)}, S&P 500 ${formatMove(on.row.call.benchPct)}`,
    result: on.row.call.hit ? "Right" : "Wrong",
  };

  return (
    <figure className={s.fig}>
      <div
        ref={box} className={s.plot} style={{ height }} tabIndex={0} role="group"
        aria-label={`Settled calls against the S&P 500. Left and right arrows read each call${onOpen ? ", Enter opens it" : ""}.`}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
      >
        <svg
          width={w} height={height} viewBox={`0 0 ${w} ${height}`} className={s.svg} data-open={(onOpen && on) || undefined} role="img" aria-labelledby={`${id}-d`}
          onPointerMove={(e) => { if (e.pointerType === "mouse") { const i = find(e); setActive(i < 0 ? null : i); } }}
          onPointerDown={(e) => { if (e.pointerType !== "mouse") { const i = find(e); readBefore.current = i >= 0 && i === active; setActive(i < 0 ? null : i); } else readBefore.current = true; }}
          onPointerLeave={(e) => { if (e.pointerType === "mouse") setActive(null); }}
          onClick={(e) => { const i = find(e); if (i >= 0 && readBefore.current) onOpen?.(rows[i].key); }}
        >
          <desc id={`${id}-d`}>
            {`${count(rows.length, "settled call")} placed by how each finished against the S&P 500 over the same days: ${ahead} ahead, ${behind} behind. The middle call finished ${against(middle)}. Every call is listed in the table on this page.`}
          </desc>

          <line x1={zero} x2={zero} y1={HEAD - 8} y2={base} className={s.zero} />
          <line x1={0} x2={w} y1={base} y2={base} className={s.axis} />
          {wide && [-0.5, 0.5].map((k) => (
            <g key={k}>
              <line x1={l.x(k * l.limit)} x2={l.x(k * l.limit)} y1={base} y2={base + 5} className={s.tickMark} />
              <text x={l.x(k * l.limit)} y={base + 21} textAnchor="middle" className={s.tick}>{Number((l.limit / 2).toFixed(1))}</text>
            </g>
          ))}
          <text x={0} y={base + 21} className={s.tick}>{l.limit} points behind</text>
          <text x={zero} y={base + 21} textAnchor="middle" className={s.mid}>{w < 400 ? "Same as S&P 500" : "Same as the S&P 500"}</text>
          <text x={w} y={base + 21} textAnchor="end" className={s.tick}>{l.limit} points ahead</text>
          {l.over.left > 0 && <text x={0} y={12} className={s.over}>{count(l.over.left, "call")} further behind</text>}
          {l.over.right > 0 && <text x={w} y={12} textAnchor="end" className={s.over}>{count(l.over.right, "call")} further ahead</text>}

          <circle cx={newestMark.x} cy={base - newestMark.up} r={l.r + 4} className={s.now} />
          {l.marks.map((m, i) => (
            <circle
              key={m.key} cx={m.x} cy={base - m.up} r={l.r - 0.75}
              className={rows[i].call.hit ? s.right : s.wrong} data-on={i === active || undefined} data-off={(active != null && i !== active) || undefined}
            />
          ))}
          {!on && (
            <g>
              <line x1={newestMark.x} x2={newestMark.x} y1={base - newestMark.up - l.r - 4} y2={base - tagUp} className={s.lead} />
              <text x={tagX} y={base - tagUp - 5} textAnchor="middle" className={s.tag}>{tag}</text>
            </g>
          )}
        </svg>

        {on && read && (
          <div className={s.read} aria-hidden="true" style={{ bottom: height - base + on.mark.up + l.r + 9, left: Math.min(Math.max(on.mark.x, 104), w - 104) }}>
            <strong>{read.title}</strong>
            <span>{read.moves}</span>
            <span>{read.result}, {against(on.row.gap)}</span>
          </div>
        )}
        <span className="sr-only" aria-live="polite">{on && read ? `${read.title}. ${read.moves}. ${read.result}, ${against(on.row.gap)}.` : ""}</span>
      </div>
    </figure>
  );
}
