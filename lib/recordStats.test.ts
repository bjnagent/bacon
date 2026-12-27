import { describe, it, expect } from "vitest";
import { callKey, countedCalls, isVoidCall, recordStats, VOID, type FiledCall } from "./recordStats";

const call = (p: Partial<FiledCall>): FiledCall => ({ instrument: "FRO", action: "buy", source: "brief", calledAt: "2026-10-01", actualPct: null, benchPct: null, hit: null, ...p });
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const day = (d: number) => `2026-10-${String(d).padStart(2, "0")}`;

describe("countedCalls", () => {
  // Production filed USD/JPY fourteen times under two spellings.
  it("folds the same idea, filed daily under two spellings, into the first call", () => {
    const calls = [1, 2, 5, 6, 7, 8].map((d, i) => call({ instrument: i % 2 ? "USDJPY" : "USD/JPY", calledAt: day(d) })).reverse();
    const { counted, repeats } = countedCalls(calls);
    expect(counted.map((c) => c.calledAt)).toEqual([day(1)]);
    expect(repeats).toHaveLength(5);
  });
  it("measures the gap from the last filing, so a long daily run stays one call", () => {
    const calls = Array.from({ length: 30 }, (_, i) => call({ calledAt: day(i + 1) }));
    expect(countedCalls(calls).counted).toHaveLength(1);
  });
  it("counts it again after more than fourteen quiet days", () => {
    expect(countedCalls([call({ calledAt: day(1) }), call({ calledAt: day(15) })]).counted).toHaveLength(1);
    expect(countedCalls([call({ calledAt: day(1) }), call({ calledAt: day(16) })]).counted).toHaveLength(2);
  });
  it("doesn't count it again while the first call is still open, however quiet it has been", () => {
    const at = (calledAt: string) => call({ calledAt, horizonDate: addDays(calledAt, 90) });
    const { counted, repeats } = countedCalls([at("2026-10-01"), at("2026-11-05"), at("2026-12-29"), at("2026-12-31")]);
    // The first runs to Dec 30. A repeat of it doesn't push that date out.
    expect(counted.map((c) => c.calledAt)).toEqual(["2026-10-01"]);
    expect(repeats).toHaveLength(3);
    expect(countedCalls([at("2026-10-01"), at("2026-11-05"), at("2026-12-30")]).counted.map((c) => c.calledAt)).toEqual(["2026-10-01", "2026-12-30"]);
  });
  it("counts a change of direction, and a change back", () => {
    const calls = [call({ calledAt: day(1) }), call({ calledAt: day(3), action: "avoid" }), call({ calledAt: day(5) })];
    expect(countedCalls(calls).counted).toHaveLength(3);
  });
  it("doesn't let a Watch in between turn the second Buy into a new call", () => {
    const { counted } = countedCalls([call({ calledAt: day(1) }), call({ calledAt: day(3), action: "watch" }), call({ calledAt: day(5) })]);
    expect(counted.map((c) => c.action)).toEqual(["buy", "watch"]);
  });
  it("treats buy and accumulate as one direction", () => {
    expect(countedCalls([call({ calledAt: day(1) }), call({ calledAt: day(2), action: "accumulate" })]).counted).toHaveLength(1);
  });
  it("sets aside baskets and sentences, whether or not grading has marked them", () => {
    const { counted, voids } = countedCalls([
      call({ instrument: "CIFR / HUT" }), call({ instrument: "PAAI, DCX, MKDW" }),
      call({ instrument: "AI-infrastructure crowding — SELL / underweight high-multipl" }),
      call({ instrument: "HG", gradedSymbol: VOID }), call({}),
    ]);
    expect(voids).toHaveLength(4);
    expect(counted).toHaveLength(1);
  });
  it("keeps the order it was given", () => {
    const calls = [call({ instrument: "EQT", calledAt: day(9) }), call({ calledAt: day(2) }), call({ instrument: "CCJ", calledAt: day(4) })];
    expect(countedCalls(calls).counted).toEqual(calls);
  });
});

describe("callKey / isVoidCall", () => {
  it("prefers what grading priced", () => {
    expect(callKey(call({ instrument: "HG", gradedSymbol: "HG=F" }))).toBe("HG=F");
    expect(callKey(call({ instrument: "HG" }))).toBe("HG");
    expect(callKey(call({ instrument: "BTC" }))).toBe(callKey(call({ instrument: "BTC-USD" })));
  });
  it("never voids a property call: a housing market isn't a ticker", () => {
    expect(isVoidCall(call({ instrument: "SG HDB", source: "property" }))).toBe(false);
  });
  it("voids a yield, which can't be bought", () => { expect(isVoidCall(call({ instrument: "^TNX" }))).toBe(true); });
});

describe("recordStats", () => {
  it("scores one result per idea and says what it set aside", () => {
    const s = recordStats([
      call({ calledAt: day(1), actualPct: 10, benchPct: 2, hit: true }),
      call({ calledAt: day(2), actualPct: 30, benchPct: 2, hit: true }),          // a repeat: must not count twice
      call({ instrument: "EQT", action: "avoid", actualPct: 6, benchPct: 4, hit: false }),
      call({ instrument: "CCJ", action: "watch", actualPct: 50, benchPct: 4 }),     // no direction, no score
      call({ instrument: "CIFR / HUT", actualPct: 80, benchPct: 1, hit: true }),   // void
      call({ instrument: "NVDA" }),                                                // too new
    ]);
    expect(s).toEqual({ filed: 6, graded: 2, hits: 1, hitRatePct: 50, benchmarked: 1, avgMovePct: 10, avgSpyPct: 2, repeats: 1, voids: 1 });
  });
  it("averages both sides over the same calls", () => {
    const s = recordStats([call({ actualPct: 10, benchPct: 4, hit: true }), call({ instrument: "SG HDB", source: "property", actualPct: 90, hit: true })]);
    expect(s).toMatchObject({ graded: 2, benchmarked: 1, avgMovePct: 10, avgSpyPct: 4 });
  });
  it("says nothing rather than zero", () => { expect(recordStats([])).toMatchObject({ hitRatePct: null, avgMovePct: null, avgSpyPct: null }); });
});
