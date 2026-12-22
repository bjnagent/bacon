import { describe, it, expect } from "vitest";
import { conePath, indexAt, linePoints, niceTicks } from "./geometry";

describe("linePoints", () => {
  it("puts the oldest on the left and the highest at the top", () => {
    const p = linePoints([1, 3, 2], 100, 40, 4);
    expect(p.map((q) => q.x)).toEqual([4, 50, 96]);
    expect(p[1].y).toBe(4);
    expect(p[0].y).toBe(36);
  });
  it("centres a flat series and survives one point or none", () => {
    expect(linePoints([5, 5], 100, 40).every((q) => q.y === 20)).toBe(true);
    expect(linePoints([5], 100, 40, 3)).toEqual([{ x: 97, y: 20 }]);
    expect(linePoints([], 100, 40)).toEqual([]);
  });
});

describe("niceTicks", () => {
  it("returns round levels inside the range", () => {
    expect(niceTicks(21.2, 27.1)).toEqual([22, 24, 26]);
    expect(niceTicks(1.071, 1.093)).toEqual([1.08, 1.09]);
    expect(niceTicks(5, 5)).toEqual([]);
  });
});

describe("indexAt", () => {
  it("finds the last session on or before a date", () => {
    const pts = [{ d: "2026-12-17" }, { d: "2026-12-18" }, { d: "2026-12-21" }];
    expect(indexAt(pts, "2026-12-20")).toBe(1);
    expect(indexAt(pts, "2026-12-01")).toBe(-1);
    expect(indexAt(pts, "2027-01-01")).toBe(2);
  });
});

describe("conePath", () => {
  it("widens with the square root of time and closes on the range", () => {
    const d = conePath({ x: 0, y: 50 }, 100, 10, 90, 4);
    // A quarter of the way along, half of the final width has opened.
    expect(d.startsWith("M0.0 50.0L25.0 30.0")).toBe(true);
    expect(d).toContain("L100.0 10.0");
    expect(d).toContain("L100.0 90.0");
    expect(d.endsWith("Z")).toBe(true);
  });
});
