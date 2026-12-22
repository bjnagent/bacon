import { describe, it, expect } from "vitest";
import { byResult, markAt, swarmLayout, swarmLimit, topBetween, type SwarmItem, type SwarmLayout } from "./swarm";

const items = (gaps: number[]): SwarmItem[] => gaps.map((gap, i) => ({ key: `k${i}`, gap }));
/** Repeatable scatter, so a failure can be reproduced. */
const scatter = (n: number, spread: number) => { let x = 7; return Array.from({ length: n }, () => { x = (x * 16807) % 2147483647; return ((x / 2147483647) * 2 - 1) * spread; }); };

const overlaps = (l: SwarmLayout) => {
  let n = 0;
  for (let i = 0; i < l.marks.length; i++) for (let j = 0; j < i; j++) {
    if (Math.hypot(l.marks[i].x - l.marks[j].x, l.marks[i].up - l.marks[j].up) < 2 * l.r - 1e-6) n++;
  }
  return n;
};

describe("swarmLimit", () => {
  it("covers every call when there are few of them", () => {
    expect(swarmLimit([3, -12.4, 8])).toBe(15);
    expect(swarmLimit([0.2])).toBe(5);
    expect(swarmLimit([])).toBe(10);
  });

  it("doesn't let one freak result squash the rest into the middle", () => {
    expect(swarmLimit([...scatter(79, 14), 310])).toBe(15);
  });

  it("still finds a scale when everything is far out", () => {
    expect(swarmLimit([420, -390])).toBe(500);
  });
});

describe("swarmLayout", () => {
  it("keeps the S&P 500 in the exact middle and x true to the result", () => {
    const l = swarmLayout(items([-10, 0, 10, 2.5]), 600, 200);
    const [a, zero, b, c] = l.marks;
    expect(zero.x).toBeCloseTo(300, 6);
    expect(zero.x - a.x).toBeCloseTo(b.x - zero.x, 6);
    expect(c.x).toBeCloseTo(l.x(2.5), 6);
    expect(l.x(0)).toBe(300);
  });

  it("rests a lone call on the axis", () => {
    const l = swarmLayout(items([4]), 360, 170);
    expect(l.marks).toHaveLength(1);
    expect(l.marks[0].up).toBeCloseTo(l.r + 1.5, 6);
  });

  it("stacks calls that landed on the same number, without overlap", () => {
    const l = swarmLayout(items([1, 1, 1, 1]), 600, 200);
    expect(new Set(l.marks.map((m) => m.x)).size).toBe(1);
    expect(overlaps(l)).toBe(0);
    expect([...l.marks].map((m) => m.up).sort((a, b) => a - b)[0]).toBeCloseTo(l.r + 1.5, 6);
  });

  it("fits 200 calls on a phone: none hidden, none overlapping, none under 8px, none off the edge", () => {
    const l = swarmLayout(items(scatter(200, 18)), 328, 176);
    expect(l.marks).toHaveLength(200);
    expect(overlaps(l)).toBe(0);
    expect(l.r).toBeGreaterThanOrEqual(4);
    for (const m of l.marks) { expect(m.x - l.r).toBeGreaterThanOrEqual(0); expect(m.x + l.r).toBeLessThanOrEqual(328); }
  });

  it("shrinks the dots before it grows the chart, then grows rather than hide any", () => {
    expect(swarmLayout(items(scatter(12, 10)), 900, 190).r).toBe(8);
    const crowd = swarmLayout(items(Array(60).fill(0)), 600, 100);
    expect(crowd.r).toBe(4);
    expect(crowd.tallest).toBeGreaterThan(100);
    expect(overlaps(crowd)).toBe(0);
  });

  it("holds outliers at the edge and counts them", () => {
    const l = swarmLayout(items([...scatter(78, 14), 310, -90]), 600, 200);
    expect(l.over).toEqual({ left: 1, right: 1 });
    expect(l.marks[78]).toMatchObject({ over: 1, gap: 310 });
    expect(l.marks[78].x).toBeCloseTo(l.x(l.limit), 6);
    expect(l.marks[79].over).toBe(-1);
  });

  it("puts the last call given on top of its pile, so the newest is never buried", () => {
    const l = swarmLayout(items([0, 0, 0, 0, 0]), 600, 300);
    const top = l.marks.reduce((a, b) => (b.up > a.up ? b : a));
    expect(top.key).toBe("k4");
  });

  it("copes with nothing to draw", () => {
    expect(swarmLayout([], 600, 200)).toMatchObject({ marks: [], tallest: 0, over: { left: 0, right: 0 } });
  });
});

describe("reading the picture", () => {
  const l = swarmLayout(items([-8, 0, 0, 9]), 600, 200);

  it("finds the dot nearest the pointer, and nothing in empty space", () => {
    expect(markAt(l, l.marks[3].x + 6, l.marks[3].up)).toBe(3);
    expect(markAt(l, 150, 150)).toBe(-1);
  });

  it("steps from the worst result to the best", () => {
    expect(byResult(l).map((i) => l.marks[i].gap)).toEqual([-8, 0, 0, 9]);
  });

  it("measures the pile under a label, leaving out the dot being labelled", () => {
    expect(topBetween(l, 280, 320)).toBeGreaterThan(l.marks[1].up);
    expect(topBetween(l, l.marks[3].x - 20, l.marks[3].x + 20, "k3")).toBe(0);
  });
});
