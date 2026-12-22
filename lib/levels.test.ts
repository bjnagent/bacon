import { describe, it, expect } from "vitest";
import { resolveInstrument } from "./instruments";
import { LEVEL_SYMBOLS, levelsFrom } from "./levels";
import type { DailySeries } from "./market";

const series = (ticker: string, closes: number[]): [string, DailySeries] => [ticker, { ticker, bars: closes.map((close, i) => ({ date: new Date(Date.parse("2026-12-21") - i * 86_400_000).toISOString().slice(0, 10), close })) }];

describe("levelsFrom", () => {
  it("dates every level and tells one session's move from a month's", () => {
    const month = Array.from({ length: 22 }, (_, i) => (i === 0 ? 5.1 : i === 21 ? 5 : 5.05));
    expect(levelsFrom(new Map([series("HG=F", month)]))).toEqual([{ group: "commodity", label: "Copper", symbol: "HG=F", value: expect.stringMatching(/^\$5\.10/), asOf: "2026-12-21", session: "+1.0%", month: "+2.0%" }]);
  });
  it("writes a pair the way the desk does, without a dollar sign", () => {
    expect(levelsFrom(new Map([series("JPY=X", [155.2, 156])]))[0]).toMatchObject({ symbol: "USD/JPY", value: "155.20", month: null });
  });
  it("gives a yield's move in points, not percent of a percent", () => {
    expect(levelsFrom(new Map([series("^TNX", [4.21, 4.24])]))[0]).toMatchObject({ value: "4.21%", session: "−0.03 points" });
  });
  it("leaves out what it has no close for", () => expect(levelsFrom(new Map())).toEqual([]));
  it("only watches symbols the resolver knows", () => { for (const s of LEVEL_SYMBOLS) expect(resolveInstrument(s)?.priced).toBe(s); });
});
