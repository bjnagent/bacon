import { describe, expect, it } from "vitest";
import { brokenIdeas, ideasToWatch, type WatchedBrief } from "./killWatch";

const item = (name: string, ticker: string, o: object = {}) => ({ name, ticker, cls: "Equity / Stock", thesis: "t", checks: "Confirm: x · Kill: y", ...o });
const brief = (brief_date: string, ...items: unknown[]): WatchedBrief => ({ id: brief_date, brief_date, kill_alert: null, items });
const ideas = ideasToWatch([brief("2026-12-22", item("Cameco Corp", "CCJ"), item("Copper", "HG", { cls: "Commodity" }), item("Oil shippers", "—"), item("Caterpillar", "CAT"))], []);
const said = (ticker: string, why = "It happened: Reuters, Dec 20.") => brokenIdeas([{ ticker, why }], ideas).map((b) => b.idea.name);

describe("brokenIdeas", () => {
  it("knows an idea by its ticker, its name, or both together", () => {
    for (const t of ["CCJ", "ccj", "Cameco Corp", "Cameco Corp (CCJ)", "1. Cameco Corp (CCJ)", "Cameco", "Cameco Corporation", "Cameco (CCJ)", "NYSE: CCJ"]) expect(said(t), t).toEqual(["Cameco Corp"]);
    for (const t of ["HG", "HG=F", "Copper"]) expect(said(t), t).toEqual(["Copper"]);
    expect(said("Oil shippers")).toEqual(["Oil shippers"]);
  });
  it("ignores an answer about anything else", () => {
    for (const t of ["None", "—", "C", "CA", "N/A", "All", "Copper miners"]) expect(said(t), t).toEqual([]);
  });
  it("ignores a reason that says nothing happened, and keeps one that is news", () => {
    for (const w of ["Nothing triggered.", "Still intact.", "The kill condition has not been met.", "Kill condition not met", "The thesis remains intact.", "None of the conditions have been met.", "No material change."]) expect(said("CCJ", w), w).toEqual([]);
    for (const w of ["No. 2 mill was shut: Reuters, Dec 20.", "No-deal exit confirmed: BBC, Dec 20.", "No evidence of a benefit in the Phase 3 trial: NEJM, Dec 18.", "No longer listed: Nasdaq removed it on Dec 19.", "The buyback was cancelled, not triggered by price: Reuters.", "The merger's closing conditions were not met: Reuters."]) expect(said("CCJ", w), w).toEqual(["Cameco Corp"]);
    for (const w of ["No kill conditions were triggered.", "None", "None identified", "Not triggered: output is steady.", "No, the plan stands.", "The condition has not been triggered.", "No evidence of a restart."]) expect(said("CCJ", w), w).toEqual([]);
    for (const w of ["No deal was reached by the Dec 20 deadline: Reuters.", "Nonetheless the restart was approved.", "Guidance was not met: Bloomberg, Dec 19.", "Triggered: the restart was brought forward."]) expect(said("CCJ", w), w).toEqual(["Cameco Corp"]);
  });
  it("reports an idea once", () => {
    expect(brokenIdeas([{ ticker: "CCJ", why: "a" }, { ticker: "Cameco Corp", why: "b" }], ideas).map((b) => b.why)).toEqual(["a"]);
  });
});

describe("ideasToWatch", () => {
  it("lets the newest mention speak for an idea, also when it is over", () => {
    const rows = [brief("2026-12-22", item("Nike", "NKE")), brief("2026-12-21", item("Cameco", "CCJ", { verdict: "invalidated" })), brief("2026-12-20", item("Cameco", "CCJ"), item("Nike", "NKE"))];
    expect(ideasToWatch(rows, [{ instrument: "CCJ" }, { instrument: "NKE" }]).map((o) => [o.ticker, o.brief.id])).toEqual([["NKE", "2026-12-22"]]);
  });
  it("skips what it can't read", () => {
    expect(ideasToWatch([brief("2026-12-22", null, {}, item("Gold", "GC=F", { checks: null })), { ...brief("2026-12-21"), items: "x" }], [])).toEqual([]);
  });
});
