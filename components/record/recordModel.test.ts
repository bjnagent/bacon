import { describe, it, expect } from "vitest";
import { countedCalls, recordStats } from "@/lib/recordStats";
import {
  actionLabel, addDays, briefResults, buildValueSeries, chartGeometry, compactUsd, count, filterCalls, fmtDate, fmtDay, gapOf,
  lessons, listOf, nameOf, nearestIndex, nextSettleDate, niceTicks, pct, pricedFrom, recordView, resultText, STAKE,
  type GradableCall, type RecordCall,
} from "./recordModel";
import { answerTitle, leftOutText } from "./RecordAnswer";

const call = (p: Partial<GradableCall>): GradableCall => ({
  instrument: "X", action: "buy", source: "brief", conviction: 3, targetText: null,
  calledAt: "2026-08-01", horizonDate: "2026-11-01",
  actualPct: null, benchPct: null, hit: null, settled: false, ...p,
});
const done = (instrument: string, actualPct: number, benchPct: number | null, hit: boolean, p: Partial<GradableCall> = {}) =>
  call({ instrument, actualPct, benchPct, hit, settled: true, ...p });
const outcomes = (calls: GradableCall[]) => recordView(calls).all.map((x) => x.outcome);

describe("briefResults", () => {
  it("counts each day's settled brief calls, leaving out open ones, repeats and other sources", () => {
    const v = recordView([
      done("A", 5, 2, true), done("B", -4, 1, false), call({ instrument: "C" }),
      done("D", 5, 2, true, { source: "analyze" }),
      done("E", 3, 2, true, { calledAt: "2026-08-02" }),
      done("A", 4, 2, true, { calledAt: "2026-08-03" }),
    ]);
    expect([...briefResults(v.all)].sort()).toEqual([["2026-08-01", { right: 1, settled: 2 }], ["2026-08-02", { right: 1, settled: 1 }]]);
  });
});

describe("recordView", () => {
  const calls = [
    done("A", 5, 2, true),
    done("B", -4, 1, false),
    call({ instrument: "C", actualPct: 1, benchPct: 3, hit: true }),        // priced once, still running
    call({ instrument: "D" }),                                                // too new to price
    call({ instrument: "E", action: "watch", actualPct: 9, benchPct: 1, settled: true }),
  ];

  it("scores only settled calls that said which way, and accounts for every other one", () => {
    const v = recordView(calls);
    expect(outcomes(calls)).toEqual(["right", "wrong", "open", "open", "ungraded"]);
    expect([v.right, v.wrong, v.open]).toEqual([1, 1, 2]);
    expect(v.leftOut).toEqual({ repeats: 0, unpriceable: 0, undirected: 1 });
    expect(v.soFar).toEqual({ priced: 1, right: 1 });
    // Nothing falls through the cracks: every call filed is in exactly one bucket.
    expect(v.right + v.wrong + v.open + v.leftOut.repeats + v.leftOut.unpriceable + v.leftOut.undirected).toBe(calls.length);
  });

  it("averages both sides over exactly the calls that have an S&P 500 comparison", () => {
    const v = recordView([...calls, done("SG HDB", 40, null, true, { source: "property" })]);
    expect(v.right).toBe(2);                         // the property call still counts as right
    expect(v.benched.map((c) => c.instrument)).toEqual(["A", "B"]);
    expect(v.average).toMatchObject({ calls: 0.5, market: 1.5, gap: -1 });
  });

  it("averages the calls to buy, and keeps the ones to avoid apart", () => {
    const v = recordView([...calls, done("TLT", -20, 2, true, { action: "avoid" }), done("KRE", -4, 4, true, { action: "sell" })]);
    expect(v.right).toBe(3);
    expect(v.average).toMatchObject({ calls: 0.5, market: 1.5, gap: -1 });
    expect(v.avoided).toMatchObject({ count: 2, calls: -12, market: 3 });
    expect(v.benched).toHaveLength(4);
    expect(recordView(calls).avoided).toBeNull();
  });

  it("counts the same call made again within two weeks once, from the first day", () => {
    const day = (calledAt: string, p: Partial<GradableCall> = {}) => done("HG=F", 3, 1, true, { calledAt, horizonDate: addDays(calledAt, 90), ...p });
    const v = recordView([
      day("2026-08-09", { hit: false, actualPct: -1 }),   // newest first, as the API returns them
      day("2026-08-04"),
      day("2026-08-03"),
    ]);
    expect(v.all.map((x) => x.outcome)).toEqual(["ungraded", "ungraded", "right"]);
    expect(v.all[0].ungraded).toEqual({ reason: "repeat", of: "2026-08-03" });
    expect(v.leftOut.repeats).toBe(2);
  });

  it("treats a change of mind, or the same call after a two-week gap, as a new one", () => {
    expect(outcomes([
      done("A", 1, 1, true, { calledAt: "2026-01-01", horizonDate: "2026-04-01" }),
      done("A", 1, 1, false, { calledAt: "2026-02-01", horizonDate: "2026-05-01", action: "sell" }),
      done("A", 1, 1, true, { calledAt: "2026-04-02", horizonDate: "2026-07-01" }),
    ])).toEqual(["right", "wrong", "right"]);
  });

  it("agrees with the shared stats helper about what counts, and with its score once everything has settled", () => {
    const rows = [
      done("GDX", 3, 1, true, { calledAt: "2026-08-01" }), done("GDX", 2, 1, true, { calledAt: "2026-08-05" }),
      done("NVDA", -4, 2, false), done("Copper producers", 9, 1, true, { gradedSymbol: "void" }),
      done("TLT", 5, 1, true, { action: "avoid", calledAt: "2026-08-20" }),
    ];
    const v = recordView(rows), s = recordStats(rows), c = countedCalls(rows);
    expect(v.leftOut).toMatchObject({ repeats: c.repeats.length, unpriceable: c.voids.length });
    expect([v.right, v.right + v.wrong]).toEqual([s.hits, s.graded]);
    expect([v.average!.calls, v.average!.market]).toEqual([s.avgMovePct, s.avgSpyPct]);
  });

  it("matches repeats on what was priced, not on how the ticker was written", () => {
    const v = recordView([
      done("Copper", 1, 1, true, { calledAt: "2026-08-02", gradedSymbol: "HG=F" }),
      done("HG", 1, 1, true, { calledAt: "2026-08-01", gradedSymbol: "HG=F" }),
    ]);
    expect(v.leftOut.repeats).toBe(1);
  });

  it("leaves out calls that name no single thing, whichever way they would have gone", () => {
    const v = recordView([done("Copper producers", 12, 1, true, { gradedSymbol: "void" }), done("A", 2, 1, true)]);
    expect(v.right).toBe(1);
    expect(v.leftOut.unpriceable).toBe(1);
    expect(v.benched).toHaveLength(1);
  });

  it("has no averages, and no NaN, before anything settles", () => {
    expect(recordView([call({})])).toMatchObject({ right: 0, wrong: 0, open: 1, average: null });
    expect(recordView([])).toMatchObject({ right: 0, open: 0, average: null, all: [] });
  });
});

describe("the answer", () => {
  const score = (right: number, wrong: number, open = 0) => answerTitle({ right, wrong, open, all: [] });

  it("reads the same whether the number is good or bad", () => {
    expect(score(31, 48)).toBe("31 of 79 calls went the right way");
    expect(score(48, 31)).toBe("48 of 79 calls went the right way");
    expect(score(0, 6)).toBe("0 of 6 calls went the right way");
  });

  it("handles the first few days of a record", () => {
    expect(score(1, 0, 8)).toBe("1 call settled, 8 still open");
    expect(score(0, 1, 8)).toBe("1 call settled, 8 still open");
    expect(score(0, 1)).toBe("1 call settled so far");
    expect(score(0, 0, 12)).toBe("12 calls open, none settled yet");
    expect(score(0, 0, 1)).toBe("1 call open, none settled yet");
    expect(score(0, 0)).toBe("No calls to score yet");
  });

  it("says what was left out, with numbers, and only what applies", () => {
    expect(leftOutText({ repeats: 14, unpriceable: 3, undirected: 1 }))
      .toBe("14 repeats of an earlier call, 3 that name no single thing to price and 1 that only says watch or hold");
    expect(leftOutText({ repeats: 1, unpriceable: 0, undirected: 0 })).toBe("1 repeat of an earlier call");
    expect(leftOutText({ repeats: 0, unpriceable: 0, undirected: 0 })).toBe("");
  });
});

describe("reading the list", () => {
  const all = recordView([
    done("A", 5, 2, true), done("B", -4, 1, false), call({ instrument: "C" }), call({ instrument: "D", action: "hold" }),
  ]).all;
  const names = (f: Parameters<typeof filterCalls>[1]) => filterCalls(all, f).map((x) => x.call.instrument);

  it("only narrows what is listed: 'all' is everything", () => {
    expect(names("all")).toEqual(["A", "B", "C", "D"]);
    expect(names("right")).toEqual(["A"]);
    expect(names("wrong")).toEqual(["B"]);
    expect(names("open")).toEqual(["C"]);
  });

  it("gives each result as a word, and never a date that has passed", () => {
    const text = (c: GradableCall, today = "2026-10-11") => resultText(recordView([c]).all[0], today);
    expect(text(done("A", 5, 2, true))).toBe("Right");
    expect(text(done("A", 5, 2, false))).toBe("Wrong");
    expect(text(call({ horizonDate: "2027-01-14" }))).toBe("Open until Jan 14");
    // Almost a year away, the day alone would read as this week.
    expect(resultText(recordView([call({ calledAt: "2026-12-27", horizonDate: "2027-12-27" })]).all[0], "2026-12-27")).toBe("Open until Dec 27, 2027");
    expect(text(call({ horizonDate: "2026-10-01" }))).toBe("Settling soon");
    expect(text(call({ action: "watch" }))).toBe("Not graded");
    expect(resultText(recordView([call({ calledAt: "2026-08-02" }), call({ calledAt: "2026-08-01" })]).all[0], "2026-10-11")).toBe("Repeat of Aug 1");
  });

  it("finds the next day something settles", () => {
    const next = (...days: string[]) => nextSettleDate(recordView(days.map((horizonDate, i) => call({ instrument: `N${"ABC"[i]}`, horizonDate }))).all, "2026-10-11");
    expect(next("2026-09-01", "2026-12-01", "2026-11-05")).toBe("2026-11-05");
    expect(next("2026-09-01")).toBeNull();
  });

  it("names things the way people say them, never by a provider's code", () => {
    const n = (instrument: string, gradedSymbol?: string) => { const x = nameOf(call({ instrument, gradedSymbol })); return [x.name, x.ticker]; };
    expect(n("NVDA")).toEqual(["NVDA", null]);
    expect(n("HG=F")).toEqual(["Copper", null]);
    expect(n("HG", "HG=F")).toEqual(["Copper", "HG"]);
    expect(n("BTC-USD")).toEqual(["Bitcoin", "BTC"]);
    expect(n("Taiwan Semiconductor", "TSM")).toEqual(["Taiwan Semiconductor", "TSM"]);
    // The letters alone could be copper or a company: shown as filed.
    expect(n("HG")).toEqual(["HG", null]);
    expect(nameOf(call({ instrument: "HG", gradedSymbol: "HG=F" })).cls).toBe("Commodity");
    expect(n("XLE (sector ETF proxy; single names to be screened)")).toEqual(["XLE", null]);
    expect(n("XLE (sector ETF proxy; single names to be screened)", "XLE")).toEqual(["XLE", null]);
    expect(n("CL (Dec contract)", "CL=F")).toEqual(["WTI crude", "CL"]);
    expect(nameOf(call({ instrument: "SG HDB", source: "property" }))).toMatchObject({ name: "SG HDB", ticker: null });
  });

  it("adds calendar days in UTC, across month and year ends", () => {
    expect(addDays("2026-10-09", 30)).toBe("2026-11-08");
    expect(addDays("2026-12-15", 30)).toBe("2027-01-14");
    expect(pricedFrom(call({ calledAt: "2026-02-01" }))).toBe("2026-03-03");
  });

  it("measures the gap in points, and only when both sides exist", () => {
    expect(gapOf({ actualPct: 21.4, benchPct: 6.1 })).toBeCloseTo(15.3, 6);
    expect(gapOf({ actualPct: 21.4, benchPct: null })).toBeNull();
  });
});

describe("lessons", () => {
  const many = (n: number, right: number, p: Partial<RecordCall>) =>
    Array.from({ length: n }, (_, i) => ({ ...done(`N${i}`, 1, 1, i < right), crowded: null, targetErrPct: null, conviction: null, ...p }));

  it("says nothing below the sample the memo needs", () => {
    expect(lessons(many(7, 7, {}), 8)).toEqual([]);
    expect(lessons([...many(12, 6, { action: "buy" }), ...many(3, 0, { action: "sell" })], 8)).toEqual([]);
  });

  it("compares groups in plain words, with the counts behind them", () => {
    const [l] = lessons([...many(20, 10, { action: "buy" }), ...many(10, 2, { action: "avoid" })], 8);
    expect(l).toMatchObject({ lead: "It spots rises better than falls.", evidence: "Calls to buy went right 10 of 20 times; calls to avoid or sell, 2 of 10." });
  });

  it("calls a small difference no difference", () => {
    const [l] = lessons([...many(20, 10, { conviction: 5 }), ...many(20, 9, { conviction: 2 })], 8);
    expect(l.lead).toBe("Being more confident hasn’t made it more right.");
  });

  it("reads target error the right way round, and stops at three", () => {
    const calls = [...many(20, 4, { crowded: "hot", conviction: 5, targetErrPct: -8 }), ...many(20, 14, { crowded: "quiet", conviction: 2, targetErrPct: -6, action: "sell" })];
    const out = lessons(calls, 8);
    expect(out).toHaveLength(3);
    expect(lessons(calls, 8, 4).find((l) => l.key === "targets")).toMatchObject({ lead: "Its price targets have been too high.", evidence: "Prices ended 7.0% below them on average, across 40 calls." });
  });
});

describe("buildValueSeries", () => {
  it("accumulates $10K per call in filing order, one point per date", () => {
    const s = buildValueSeries([
      call({ calledAt: "2026-08-03", actualPct: 10, benchPct: 2 }),
      call({ calledAt: "2026-08-01", actualPct: -5, benchPct: 1 }),
      call({ calledAt: "2026-08-03", actualPct: 0, benchPct: 0 }),
    ]);
    expect(s.map((p) => p.date)).toEqual(["2026-08-01", "2026-08-03"]);
    expect(s[0]).toMatchObject({ calls: 1, invested: STAKE, value: 9500, spyValue: 10100 });
    expect(s[1]).toMatchObject({ calls: 3, invested: 3 * STAKE, value: 30500, spyValue: 30300 });
  });

  it("leaves out unpriced and unbenchmarked calls from BOTH lines", () => {
    const s = buildValueSeries([
      call({ calledAt: "2026-08-01", actualPct: 4, benchPct: 1 }),
      call({ calledAt: "2026-08-02", actualPct: 80, benchPct: null }),   // property: no S&P 500 comparison
      call({ calledAt: "2026-08-03" }),                                   // not graded yet
    ]);
    expect(s).toHaveLength(1);
    expect(s[0].invested).toBe(STAKE);
  });

  it("puts no money into a name it said to avoid", () => {
    const s = buildValueSeries([call({ actualPct: 10, benchPct: 2 }), call({ action: "avoid", actualPct: -30, benchPct: 2 })]);
    expect(s[0]).toMatchObject({ calls: 1, invested: STAKE, value: 11000 });
  });

  it("ends on exactly the gap the sentence at the top reports, in dollars", () => {
    const v = recordView([
      done("F", -30, 2, true, { calledAt: "2026-07-02", action: "avoid" }),
      done("A", 12, 3, true, { calledAt: "2026-07-01" }),
      done("B", -6, 2, false, { calledAt: "2026-07-09" }),
      done("C", 4, -1, true, { calledAt: "2026-07-20" }),
      done("D", 40, null, true, { calledAt: "2026-07-25", source: "property" }),
      call({ instrument: "E", actualPct: 30, benchPct: 1, hit: true }),      // still open: in neither
    ]);
    const last = buildValueSeries(v.benched).at(-1)!;
    expect(last.calls).toBe(3);
    expect(((last.value - last.spyValue) / last.invested) * 100).toBeCloseTo(v.average!.gap, 6);
  });
});

describe("niceTicks", () => {
  it("spans the range on round steps and includes zero", () => {
    expect(niceTicks(0, 5120, 4)).toEqual([0, 2000, 4000, 6000]);
    const t = niceTicks(-1800, 5200, 4);
    expect(t[0]).toBeLessThanOrEqual(-1800);
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(5200);
    expect(t).toContain(0);
  });

  it("copes with a flat series", () => {
    const t = niceTicks(0, 0);
    expect(t.length).toBeGreaterThan(1);
    expect(t).toContain(0);
  });
});

describe("chartGeometry", () => {
  const points = buildValueSeries([
    call({ calledAt: "2026-08-01", actualPct: 5, benchPct: 1 }),
    call({ calledAt: "2026-08-02", actualPct: -3, benchPct: 1 }),
    call({ calledAt: "2026-08-31", actualPct: 8, benchPct: 2 }),
  ]);
  const g = chartGeometry(points, 600, 240);

  it("places points by real time, so a quiet month reads as a gap", () => {
    expect(g.xs[0]).toBe(g.plot.left);
    expect(g.xs[2]).toBe(g.plot.right);
    expect(g.xs[1] - g.xs[0]).toBeLessThan((g.xs[2] - g.xs[1]) / 10);
  });

  it("keeps $0 inside the plot and draws both lines from the left edge", () => {
    expect(g.zeroY).toBeGreaterThanOrEqual(g.plot.top);
    expect(g.zeroY).toBeLessThanOrEqual(g.plot.bottom);
    expect(g.callsPath.startsWith(`M${g.plot.left} `)).toBe(true);
    expect(g.spyPath.split("L")).toHaveLength(3);
  });

  it("keeps the two end labels apart and inside the plot, in the lines' own order", () => {
    const near = chartGeometry(buildValueSeries([call({ calledAt: "2026-08-01", actualPct: 2, benchPct: 2 }), call({ calledAt: "2026-08-20", actualPct: 3, benchPct: 2.9 })]), 360, 236, 84);
    expect(near.labels.market - near.labels.calls).toBeGreaterThanOrEqual(38 - 1e-9);
    for (const l of [near.labels.calls, near.labels.market]) { expect(l).toBeGreaterThan(near.plot.top); expect(l).toBeLessThan(near.plot.bottom); }
  });

  it("snaps a pointer to the nearest filing date", () => {
    expect(nearestIndex(g.xs, g.plot.left + 3)).toBe(0);
    expect(nearestIndex(g.xs, g.plot.right - 40)).toBe(2);
  });
});

describe("formatting", () => {
  it("formats calendar days the same everywhere (UTC, en-US)", () => {
    expect(fmtDay("2026-10-09")).toBe("Oct 9");
    expect(fmtDate("2026-10-09T23:30:00Z")).toBe("Oct 9, 2026");
  });

  it("signs percentages and compacts axis money", () => {
    expect(pct(5.26)).toBe("+5.3%");
    expect(pct(-2)).toBe("−2.0%");
    expect(pct(null)).toBe("–");
    expect(compactUsd(0)).toBe("$0");
    expect(compactUsd(2500)).toBe("+$2.5K");
    expect(compactUsd(-4000)).toBe("−$4K");
  });

  it("counts and lists in words", () => {
    expect(count(1, "call")).toBe("1 call");
    expect(count(2, "call is", "calls are")).toBe("2 calls are");
    expect(listOf(["a", "b", "c"])).toBe("a, b and c");
    expect(listOf(["a"])).toBe("a");
  });

  it("sentence-cases the action head", () => {
    expect(actionLabel("accumulate")).toBe("Accumulate");
    expect(actionLabel("Buy — catalyst tonight")).toBe("Buy");
    expect(actionLabel("")).toBe("Call");
  });
});
