// Pure chart maths, kept out of the components so the awkward cases (one point,
// a flat line, a cone wider than the history) are tested without a browser.

export interface Pt { x: number; y: number }

/** Map values onto a box, oldest at the left. A flat series sits mid-height. */
export function linePoints(values: number[], w: number, h: number, pad = 3): Pt[] {
  const n = values.length;
  if (!n) return [];
  const lo = Math.min(...values), hi = Math.max(...values);
  const span = hi - lo;
  return values.map((v, i) => ({
    x: n === 1 ? w - pad : pad + (i / (n - 1)) * (w - 2 * pad),
    y: span === 0 ? h / 2 : h - pad - ((v - lo) / span) * (h - 2 * pad),
  }));
}

export function toPath(pts: Pt[]): string {
  return pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("");
}

/** Which way a run of prices went, end against start. */
export function trend(values: number[]): "up" | "down" | "flat" {
  const a = values[0], b = values[values.length - 1];
  return a === undefined || a === b ? "flat" : b > a ? "up" : "down";
}

/** Two to four round price levels inside [lo, hi]. */
export function niceTicks(lo: number, hi: number, target = 3): number[] {
  if (!(hi > lo)) return [];
  const raw = (hi - lo) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** Index of the last point on or before `date`; -1 when the series starts later. */
export function indexAt(points: { d: string }[], date: string): number {
  let at = -1;
  for (let i = 0; i < points.length; i++) { if (points[i].d <= date) at = i; else break; }
  return at;
}

/**
 * The outline of a range that widens from one point to [lo, hi] over `w`
 * pixels. Uncertainty grows with the square root of time, so the edge is a
 * curve: most of a month's usual swing is already possible after two weeks, and
 * a straight wedge would say otherwise.
 */
export function conePath(from: Pt, w: number, hiY: number, loY: number, steps = 14): string {
  const at = (y: number, k: number): Pt => ({ x: from.x + (k / steps) * w, y: from.y + (y - from.y) * Math.sqrt(k / steps) });
  const up = Array.from({ length: steps }, (_, k) => at(hiY, k + 1));
  const down = Array.from({ length: steps }, (_, k) => at(loY, steps - k));
  return `${toPath([from, ...up, ...down])}Z`;
}
