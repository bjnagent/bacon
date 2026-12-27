import { describe, it, expect } from "vitest";
import type { RecordCall } from "@/components/record/recordModel";
import type { Idea, PriceSeries, SeriesPoint } from "@/lib/marketTypes";
import { callsFor, chartMarks, identify, ideaFor, isSame, lookUp, outcome, readQuery, runsFor, tagFor, typedName } from "./name";

const COPPER = { cls: "Commodity", sure: true };

describe("identify", () => {
  it("calls things what people call them, never by a provider code", () => {
    for (const [sym, title] of [["HG=F", "Copper"], ["BTC-USD", "Bitcoin"], ["^GSPC", "S&P 500"], ["NVDA", "NVDA"]] as const) {
      const id = identify(sym);
      expect(id.title).toBe(title);
      expect(tagFor(id, id.title)).not.toMatch(/[=^]|-USD/);
    }
    expect(tagFor(identify("JPY=X"), identify("JPY=X").title)).toBe("USD/JPY");
    expect(tagFor(identify("HG=F"), "Copper")).toBe("");
  });

  it("lets a filed class settle letters that mean two things, and offers the other when nothing has", () => {
    const copper = identify("HG", [COPPER]);
    expect(copper).toMatchObject({ priceKey: "HG=F", asset: "HG=F", title: "Copper", other: null });
    const open = identify("HG");
    expect(open.ins?.kind).toBe("equity");
    expect(open.other).toMatchObject({ label: "Copper", symbol: "HG=F", cls: "Commodity" });
    // The app says "stock" when it was never told, so on its own that settles nothing.
    expect(identify("HG", [{ cls: "Equity / Stock" }]).other).not.toBeNull();
    expect(identify("HG", [{ cls: "Equity / Stock", sure: true }]).other).toBeNull();
  });

  it("files one name under one spelling", () => {
    expect(identify("JPY=X").asset).toBe("USD/JPY");
    expect(identify("NVDA").asset).toBe("NVDA");
  });
});

describe("matching", () => {
  it("matches spellings of the same instrument", () => {
    const yen = identify("JPY=X");
    expect(isSame(yen, "USD/JPY")).toBe(true);
    expect(isSame(yen, "EUR/USD")).toBe(false);
    expect(isSame(identify("BTC", [{ cls: "Crypto", sure: true }]), "BTC-USD")).toBe(true);
  });

  it("never puts copper's record under the insurer that shares its letters", () => {
    const insurer = identify("HG", [{ cls: "Equity / Stock", sure: true }]);
    const copper = identify("HG", [COPPER]);
    expect(isSame(copper, "HG=F")).toBe(true);
    expect(isSame(copper, "HG")).toBe(true);
    expect(isSame(insurer, "HG=F")).toBe(false);
    expect(isSame(insurer, "HG")).toBe(false);
    expect(isSame(insurer, "HG", "Equity / Stock")).toBe(true);
  });

  it("finds the idea and the runs for a name", () => {
    const ideas = [{ id: "1", symbol: "HG=F", ticker: "HG", cls: "Commodity" }, { id: "2", symbol: "FRO", ticker: "FRO", cls: "Equity / Stock" }] as Idea[];
    expect(ideaFor(ideas, identify("FRO"))?.id).toBe("2");
    expect(ideaFor(ideas, identify("HG=F"))?.id).toBe("1");
    expect(ideaFor(ideas, identify("MSFT"))).toBeNull();
    const runs = [{ id: "a", symbol: "NKE", query: "Nike", asset_class: "Equity / Stock" }] as Parameters<typeof runsFor>[0];
    expect(runsFor(runs, identify("NKE")).map((r) => r.id)).toEqual(["a"]);
  });

  it("only shows a typed name when it is a name", () => {
    expect(typedName({ symbol: "NKE", query: "Nike" })).toBe("Nike");
    expect(typedName({ symbol: "HG", query: "HG=F" })).toBe("");
    expect(typedName({ symbol: "NKE", query: "nke" })).toBe("");
  });
});

let n = 0;
const call = (calledAt: string, over: Partial<RecordCall> = {}) => ({
  id: `c${++n}`, instrument: "FRO", action: "Accumulate", source: "desk", conviction: null, targetText: null, calledAt,
  horizonDate: "2027-03-01", actualPct: null, benchPct: null, hit: null, settled: false, graded_symbol: "FRO", gradedSymbol: "FRO", ...over,
} as unknown as RecordCall);
const pts = (from: string, count: number, start = 100): SeriesPoint[] => Array.from({ length: count }, (_, i) => ({
  d: new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10), c: start + i,
}));
const seriesOf = (points: SeriesPoint[]) => ({ points, last: points[points.length - 1].c, live: false } as unknown as PriceSeries);

describe("past calls", () => {
  it("keeps only this name's calls, newest first, whatever the result", () => {
    const got = callsFor([
      call("2026-06-01", { actualPct: -12, benchPct: 3, hit: false, settled: true }),
      call("2026-09-01", { action: "Sell" }),
      call("2026-09-02", { instrument: "NVDA", gradedSymbol: "NVDA" } as Partial<RecordCall>),
    ], identify("FRO"));
    expect(got.map((p) => p.call.calledAt)).toEqual(["2026-09-01", "2026-06-01"]);
  });

  it("reads a graded symbol as exact, so shared letters can't cross over", () => {
    const calls = [call("2026-09-01", { instrument: "HG", gradedSymbol: "HG=F" } as Partial<RecordCall>), call("2026-10-01", { instrument: "HG", gradedSymbol: "HG" } as Partial<RecordCall>)];
    expect(callsFor(calls, identify("HG", [COPPER])).map((p) => p.call.calledAt)).toEqual(["2026-09-01"]);
    expect(callsFor(calls, identify("HG", [{ cls: "Equity / Stock", sure: true }])).map((p) => p.call.calledAt)).toEqual(["2026-10-01"]);
  });

  it("shows a graded call with the record's own figures, and a new one with the move so far", () => {
    const [recent, graded] = callsFor([
      call("2026-06-01", { actualPct: -12, benchPct: 3, hit: false, settled: true }), call("2026-12-03", { action: "Sell" }),
    ], identify("FRO"));
    const fro = seriesOf(pts("2026-12-01", 11)), spy = seriesOf(pts("2026-12-01", 11, 500));
    expect(outcome(graded, fro, spy, "2026-12-12")).toMatchObject({ move: -12, bench: 3 });
    const o = outcome(recent, fro, spy, "2026-12-12");
    expect(o.move).toBeCloseTo((110 / 102 - 1) * 100, 5);
    expect(o.bench).toBeCloseTo((510 / 502 - 1) * 100, 5);
  });

  it("gives no figure when no session has closed since the call, or there is no price", () => {
    const [p] = callsFor([call("2026-12-11")], identify("FRO"));
    expect(outcome(p, seriesOf(pts("2026-12-01", 11)), null, "2026-12-12")).toMatchObject({ move: null, bench: null });
    expect(outcome(p, null, null, "2026-12-12").move).toBeNull();
  });
});

describe("chart marks", () => {
  const points = pts("2026-10-01", 60);
  const calls = callsFor([call("2026-10-05", { action: "Buy" }), call("2026-10-07", { action: "Sell" }), call("2026-11-20", { action: "Accumulate" })], identify("FRO"));
  const at = (gap: number, idea: Idea | null = null) => chartMarks({ calls, idea, points, gap }).map((m) => m.label);

  it("starts with the newest and drops labels that would print over each other", () => {
    expect(at(10)).toEqual(["Accumulate Nov 20", "Sell Oct 7"]);
    expect(at(1)).toEqual(["Accumulate Nov 20", "Sell Oct 7", "Buy Oct 5"]);
  });

  it("puts the day today's idea was flagged first, in place of the calls it is made of", () => {
    expect(at(10, { status: "standing", firstFlagged: "2026-11-18" } as Idea)).toEqual(["Flagged Nov 18", "Sell Oct 7"]);
  });

  it("marks nothing that hasn't had a session since, or is off the chart", () => {
    const late = callsFor([call(points[points.length - 1].d), call("2026-01-05")], identify("FRO"));
    expect(chartMarks({ calls: late, idea: null, points, gap: 5 })).toEqual([]);
  });
});

describe("look up", () => {
  const known = [
    { symbol: "NVDA", cls: "Equity / Stock", name: "", from: "You track it" },
    { symbol: "FRO", cls: "Equity / Stock", name: "Frontline", from: "In the latest brief" },
    { symbol: "HG=F", cls: "Commodity", name: "Copper", from: "In the latest brief" },
  ];
  const titles = (q: string) => lookUp(q, known).map((o) => o.title);

  it("finds a name you have by symbol or by name", () => {
    expect(lookUp("front", known)[0]).toMatchObject({ symbol: "FRO", title: "Frontline" });
    expect(lookUp("nvda", known).map((o) => o.symbol)).toEqual(["NVDA"]);
    expect(titles("n")).toContain("NVDA");
  });

  it("asks which one only when the letters mean two things", () => {
    expect(readQuery("HG").map((o) => o.title)).toEqual(["HG", "Copper"]);
    expect(readQuery("MSFT")).toHaveLength(1);
    expect(readQuery("USD/JPY")).toHaveLength(1);
  });

  it("offers nothing for nothing, and never a provider code", () => {
    expect(lookUp("  ", known)).toEqual([]);
    for (const q of ["copper", "hg", "btc", "hg=f"]) for (const t of titles(q)) expect(t).not.toMatch(/=F|-USD|\^/i);
  });
});

describe("lookUp with company names", () => {
  const NIKE = { symbol: "NKE", name: "Nike" }, TANGO = { symbol: "TNGX", name: "Tango Therapeutics" };
  it("opens the company someone named, and says the text itself is only a guess", () => {
    const [first, second] = lookUp("nike", [], [NIKE]);
    expect(first).toMatchObject({ symbol: "NKE", title: "Nike" });
    expect(first.guess).toBeUndefined();
    expect(second).toMatchObject({ symbol: "NIKE", guess: true });
  });
  it("gives a typed ticker its company's name, once", () => {
    const out = lookUp("nke", [], [NIKE]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ symbol: "NKE", title: "Nike" });
    expect(out[0].guess).toBeUndefined();
  });
  it("never lets a name take over something that could be a ticker, or a commodity", () => {
    expect(lookUp("tan", [], [TANGO]).map((o) => o.symbol)).toEqual(["TAN", "TNGX"]);
    expect(lookUp("gold", [], [{ symbol: "GORO", name: "Gold Resource" }])[0]).toMatchObject({ title: "Gold", symbol: "GC=F" });
  });
});
