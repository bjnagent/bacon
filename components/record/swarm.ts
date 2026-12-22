// Where each dot goes in the picture of the record. Pure, so the awkward cases
// (one call, two hundred on the same number, an outlier at +300) are tested
// without a browser.
//
// Dots pile up from the axis like coins dropped into a slot: each takes the
// lowest free place at its own x, so x is always exact and height only ever
// means "several calls landed here".

export interface SwarmItem {
  key: string;
  /** Percentage points ahead of (+) or behind (−) the S&P 500. */
  gap: number;
}

export interface SwarmMark {
  key: string;
  gap: number;
  /** Pixels from the left edge. */
  x: number;
  /** Pixels from the axis up to the dot's centre. */
  up: number;
  /** Beyond the end of the scale, so drawn at its edge: −1 left, 1 right. */
  over: -1 | 0 | 1;
}

export interface SwarmLayout {
  marks: SwarmMark[];
  /** The scale runs from −limit to +limit, so 0 is always the middle. */
  limit: number;
  r: number;
  /** Tallest pile, in pixels from the axis. */
  tallest: number;
  x: (gap: number) => number;
  over: { left: number; right: number };
}

const LIMITS = [5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200];

/**
 * How far the scale reaches each way: the smallest round number that covers at
 * least 95% of the calls. One freak result shouldn't squash the other seventy
 * into the middle; it sits at the edge and is counted there.
 */
export function swarmLimit(gaps: number[]): number {
  if (!gaps.length) return 10;
  const sizes = gaps.map(Math.abs).sort((a, b) => a - b);
  const need = sizes[Math.ceil(sizes.length * 0.95) - 1];
  return LIMITS.find((l) => l >= need) ?? Math.ceil(need / 100) * 100;
}

/** Stack marks of radius `r` with `air` between them; the last item given ends up on top. */
function pile(items: { x: number }[], r: number, air: number): number[] {
  const d = 2 * r + air;
  const up: number[] = [];
  const order = items.map((_, i) => i);
  // Left to right packs tightest; the final item is placed last so that nothing
  // can cover it.
  const last = order.pop();
  order.sort((a, b) => items[a].x - items[b].x);
  if (last != null) order.push(last);

  const placed: number[] = [];
  for (const i of order) {
    const near = placed.filter((j) => Math.abs(items[j].x - items[i].x) < d - 1e-9);
    const rest = near.map((j) => up[j] + Math.sqrt(d * d - (items[j].x - items[i].x) ** 2));
    const clear = (h: number) => near.every((j) => (items[j].x - items[i].x) ** 2 + (up[j] - h) ** 2 >= d * d - 1e-6);
    up[i] = [r + air, ...rest].filter((h) => h >= r + air - 1e-9 && clear(h)).sort((a, b) => a - b)[0];
    placed.push(i);
  }
  return up;
}

/**
 * Lay the calls out across `width` pixels. Dots are as large as they can be
 * without any pile passing `maxHeight`, and never smaller than 8px across: past
 * that the chart grows taller instead. The LAST item is guaranteed to sit on
 * top of its pile, which is where the caller puts the newest call.
 */
export function swarmLayout(items: SwarmItem[], width: number, maxHeight: number): SwarmLayout {
  const limit = swarmLimit(items.map((i) => i.gap));
  const build = (r: number): SwarmLayout => {
    const inset = r + 4;
    const x = (gap: number) => inset + ((Math.min(Math.max(gap, -limit), limit) + limit) / (2 * limit)) * (width - 2 * inset);
    const at = items.map((i) => ({ x: x(i.gap) }));
    const up = pile(at, r, 1.5);
    const marks = items.map((i, n): SwarmMark => ({ key: i.key, gap: i.gap, x: at[n].x, up: up[n], over: i.gap > limit ? 1 : i.gap < -limit ? -1 : 0 }));
    return {
      marks, limit, r, x,
      tallest: marks.reduce((t, m) => Math.max(t, m.up + r), 0),
      over: { left: marks.filter((m) => m.over < 0).length, right: marks.filter((m) => m.over > 0).length },
    };
  };
  for (let r = 8; r > 4; r -= 0.5) {
    const l = build(r);
    if (l.tallest <= maxHeight) return l;
  }
  return build(4);
}

/** Height of the pile between two x positions, ignoring one mark (for placing a label above it). */
export function topBetween(l: SwarmLayout, from: number, to: number, except?: string): number {
  return l.marks.reduce((t, m) => (m.key !== except && m.x + l.r > from && m.x - l.r < to ? Math.max(t, m.up + l.r) : t), 0);
}

/** The mark under or nearest a point (`up` is measured from the axis), or −1 if none is within `reach`. */
export function markAt(l: SwarmLayout, x: number, up: number, reach = 28): number {
  let best = -1, bestD = reach * reach;
  l.marks.forEach((m, i) => {
    const d = (m.x - x) ** 2 + (m.up - up) ** 2;
    if (d < bestD) { best = i; bestD = d; }
  });
  return best;
}

/** Indexes of the marks from the worst result to the best, for stepping through with the arrow keys. */
export const byResult = (l: SwarmLayout): number[] =>
  l.marks.map((_, i) => i).sort((a, b) => l.marks[a].gap - l.marks[b].gap || l.marks[a].up - l.marks[b].up);
