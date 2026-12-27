"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import s from "./ValueChart.module.css";
import { chartGeometry, compactUsd, count, fmtDate, fmtDay, nearestIndex, pct, signedUsd0, usd0, type ValuePoint } from "./recordModel";

// $10,000 in every settled call to buy against the same money in the S&P 500: an ink
// line, a dashed grey one, and each named at its end. Y is the cumulative gain
// or loss, not the raw value: the stake grows by $10,000 a call, so raw value is
// two near-identical staircases and the gap, which is the thing worth seeing,
// disappears into the scale.

const HEIGHT = 236;

export function ValueChart({ points }: { points: ValuePoint[] }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => { if (e) setWidth(Math.max(240, Math.round(e.contentRect.width))); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const g = useMemo(() => chartGeometry(points, width, HEIGHT, width < 520 ? 84 : 112), [points, width]);
  const last = points[points.length - 1];
  if (!last || points.length < 2) return null;

  const first = points[0];
  const n = points.length;
  const at = active != null && active < n ? active : null;
  const show = at ?? n - 1;

  const pick = (e: PointerEvent<SVGSVGElement>) => setActive(nearestIndex(g.xs, e.clientX - e.currentTarget.getBoundingClientRect().left));
  const onKey = (e: KeyboardEvent) => {
    const to = e.key === "ArrowLeft" ? Math.max(0, show - 1)
      : e.key === "ArrowRight" ? Math.min(n - 1, show + 1)
        : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
    if (to != null) { e.preventDefault(); setActive(to); }
    else if (e.key === "Escape") setActive(null);
  };

  const gain = last.value - last.invested, market = last.spyValue - last.invested;
  const readout = at != null ? { day: `Calls up to ${fmtDay(points[at].date)}`, calls: signedUsd0(g.gain[at]), market: signedUsd0(g.spyGain[at]) } : null;

  return (
    <div
      ref={box} className={s.plot} style={{ height: HEIGHT }} tabIndex={0} role="group"
      aria-label="$10,000 in every call to buy against the S&P 500. Left and right arrows read each date."
      onKeyDown={onKey} onBlur={() => setActive(null)}
    >
      <svg
        width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} className={s.svg} role="img" aria-labelledby={`${id}-d`}
        onPointerMove={pick} onPointerDown={pick}
        onPointerLeave={(e) => { if (e.pointerType === "mouse") setActive(null); }}
        onPointerCancel={() => setActive(null)}
      >
        <desc id={`${id}-d`}>
          {`Gain or loss on $10,000 in each of ${count(last.calls, "settled call")} to buy made from ${fmtDate(first.date)} to ${fmtDate(last.date)}: ${signedUsd0(gain)} (${pct((gain / last.invested) * 100)}) on ${usd0(last.invested)}. The same money in the S&P 500 over the same days: ${signedUsd0(market)} (${pct((market / last.invested) * 100)}).`}
        </desc>
        {g.yTicks.map((t) => (
          <g key={t.value}>
            <line x1={g.plot.left} x2={g.plot.right} y1={t.y} y2={t.y} className={t.value === 0 ? s.zero : s.grid} />
            <text x={g.plot.left - 9} y={t.y + 4} className={s.tick} textAnchor="end">{compactUsd(t.value)}</text>
          </g>
        ))}
        <text x={g.plot.left} y={HEIGHT - 4} className={s.tick}>{fmtDay(first.date)}</text>
        <text x={g.plot.right} y={HEIGHT - 4} className={s.tick} textAnchor="end">{fmtDay(last.date)}</text>

        <path d={g.spyPath} className={s.market} />
        <path d={g.callsPath} className={s.calls} />
        <circle cx={g.xs[n - 1]} cy={g.y(gain)} r={5} className={s.end} />

        <text x={g.plot.right + 12} y={g.labels.calls - 3} className={s.name}>Its calls<tspan x={g.plot.right + 12} dy={17} className={s.sum}>{signedUsd0(gain)}</tspan></text>
        <text x={g.plot.right + 12} y={g.labels.market - 3} className={s.nameMarket}>S&amp;P 500<tspan x={g.plot.right + 12} dy={17} className={s.sum}>{signedUsd0(market)}</tspan></text>

        {at != null && (
          <g pointerEvents="none">
            <line x1={g.xs[at]} x2={g.xs[at]} y1={g.plot.top} y2={g.plot.bottom} className={s.cross} />
            <circle cx={g.xs[at]} cy={g.y(g.spyGain[at])} r={4} className={s.dot} />
            <circle cx={g.xs[at]} cy={g.y(g.gain[at])} r={4} className={s.dot} />
          </g>
        )}
      </svg>
      {readout && at != null && (
        <div className={s.read} aria-hidden="true" style={g.xs[at] > width / 2 ? { right: width - g.xs[at] + 10 } : { left: g.xs[at] + 10 }}>
          {readout.day}<br /><strong>{readout.calls}</strong>, S&amp;P 500 {readout.market}
        </div>
      )}
      <span className="sr-only" aria-live="polite">{readout ? `${readout.day}: its calls ${readout.calls}, S&P 500 ${readout.market}` : ""}</span>
    </div>
  );
}
