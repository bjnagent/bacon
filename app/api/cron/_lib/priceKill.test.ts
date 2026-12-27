import { describe, it, expect } from "vitest";
import type { WatchedIdea } from "./killWatch";
import { checkCloses, closedPast, priceKill } from "./priceKill";

const oil = { name: "Crude oil", ticker: "CL=F", cls: "Commodity" };
const ccj = { name: "Cameco", ticker: "CCJ", cls: "Equity / Stock" };
const one = (idea: typeof oil, kill: string) => priceKill(idea, kill);

describe("priceKill", () => {
  it.each([
    [ccj, "CCJ closes below $45.", "CCJ", true, 45],
    [ccj, "Cameco closes below $45", "CCJ", true, 45],
    [ccj, "The stock closes back below $45.50.", "CCJ", true, 45.5],
    [ccj, "A close below $45.", "CCJ", true, 45],
    [oil, "Brent closes below $80.", "BZ=F", true, 80],
    [{ name: "Bitcoin", ticker: "BTC-USD", cls: "Crypto" }, "Bitcoin closes under $70,227", "BTC-USD", true, 70227],
    [{ name: "Yen", ticker: "USDJPY", cls: "FX" }, "USD/JPY breaks above 160", "JPY=X", false, 160],
  ])("reads %o %s", (idea, kill, symbol, below, level) => {
    expect(one(idea, kill)).toMatchObject({ tests: [{ symbol, below, level }], whole: true });
  });

  it("keeps the price half of an either-or, and says something is left to look up", () => {
    expect(one({ name: "Copper", ticker: "HG=F", cls: "Commodity" }, "Renewed tariff threats between the U.S. and China, or copper falling back below $5.20."))
      .toMatchObject({ tests: [{ symbol: "HG=F", whose: "Copper", below: true, level: 5.2 }], whole: false });
  });

  it.each([
    "Brent closing below $80 with no shipping-rate increase.",   // two things at once
    "Brent and WTI close below $80",
    "A weekly close below $80",
    "Brent closes below $80 for two weeks",
    "Revenue growth falls below 10%",
    "Gross margin drops below 40",
    "Next-quarter guide is cut below $19.5B",
    "Free cash flow falls below $2 billion",
    "10Y rises further above 5.1% while the dollar strengthens",
    "The spread closes back under $10",
    "Oil breaks decisively lower",
    "A strike ends before 31 January",
    "Brent closes below $80 by March 31",                       // a later close would not count
    "Brent closes below $80 before 31 January.",
  ])("leaves %s alone", (kill) => { expect(one(oil, kill)).toBeNull(); });
});

describe("whose price it is", () => {
  const silver = { name: "Silver", ticker: "SLV", cls: "ETF / Fund" };
  const oxy = { name: "Occidental", ticker: "OXY", cls: "Equity / Stock" };
  it("never checks a metal's level against the fund that holds it", () => {
    expect(one(silver, "Silver closes below $65")).toBeNull();
    expect(one(silver, "A close below $65")).toBeNull();
    expect(one(silver, "SLV closes below $60")).toMatchObject({ tests: [{ symbol: "SLV" }] });
    expect(one(silver, "The fund closes below $60")).toMatchObject({ tests: [{ symbol: "SLV" }] });
  });
  it("doesn't guess who the second half of an either-or is about", () => {
    for (const kill of ["Crude stalls or falls below $60", "Crude stalls, or it falls below $60", "Crude stalls or the price falls below $60"]) expect(one(oxy, kill)).toBeNull();
    expect(one(oxy, "Crude stalls or the stock falls below $60")).toMatchObject({ tests: [{ symbol: "OXY" }], whole: false });
    expect(one(oxy, "Crude stalls or a close below $60")).toMatchObject({ tests: [{ symbol: "OXY" }] });
  });
});

describe("closedPast", () => {
  const series = (...closes: [string, number][]) => ({ ticker: "CCJ", bars: closes.map(([date, close]) => ({ date, close })).reverse() });
  const test = { symbol: "CCJ", whose: "Cameco", below: true, level: 45 };

  it("gives the first close past the level since the idea was written", () => {
    const s = series(["2026-12-18", 50], ["2026-12-21", 47], ["2026-12-22", 44.1], ["2026-12-23", 46], ["2026-12-24", 43]);
    expect(closedPast(test, s, "2026-12-21")).toEqual({ broke: true, date: "2026-12-22", close: 44.1 });
  });
  it("says it stands when no close went past it, and a close on the level is not past it", () => {
    expect(closedPast(test, series(["2026-12-18", 50], ["2026-12-21", 45]), "2026-12-21")).toEqual({ broke: false });
  });
  it("won't say before there has been a close, or when the level was already passed", () => {
    expect(closedPast(test, series(["2026-12-18", 50]), "2026-12-21")).toBeNull();
    expect(closedPast(test, series(["2026-12-18", 44], ["2026-12-21", 43]), "2026-12-21")).toBeNull();
    expect(closedPast(test, null, "2026-12-21")).toBeNull();
  });
  it("won't compare a level in another unit", () => {
    expect(closedPast({ symbol: "HG=F", whose: "Copper", below: true, level: 12000 }, series(["2026-12-18", 5.4], ["2026-12-21", 5.3]), "2026-12-21")).toBeNull();
  });
});

describe("checkCloses", () => {
  const brief = { id: "b", brief_date: "2026-12-21", items: [], kill_alert: null };
  const idea = (o: typeof ccj, kill: string) => ({ ...o, checks: `Confirm: x · Kill: ${kill}`, brief, symbol: null } as unknown as WatchedIdea);
  const prices = (symbol: string, ...closes: number[]) => [symbol, { ticker: symbol, bars: closes.map((close, i) => ({ date: `2026-12-${18 + (i ? i + 2 : 0)}`, close })).reverse() }] as const;

  it("says what closed where, and leaves nothing to ask", () => {
    const { broken, ask } = checkCloses([idea(oil, "Brent closes below $80")], new Map([prices("BZ=F", 84, 81, 78.4)]));
    expect(broken.map((b) => b.why)).toEqual(["Brent closed at $78.40 on December 22, below the $80 that would prove this wrong."]);
    expect(ask).toEqual([]);
  });
  it("asks nothing about a level that held, and passes on what it knows of an either-or", () => {
    const { broken, ask } = checkCloses([idea(ccj, "CCJ closes below $45"), idea(oil, "A ceasefire is signed, or Brent closes below $80")], new Map([prices("CCJ", 50, 49), prices("BZ=F", 84, 81)]));
    expect(broken).toEqual([]);
    expect(ask.map((q) => [q.idea.name, q.known])).toEqual([["Crude oil", " (checked against real closes: Brent has not closed below $80)"]]);
  });
  it("asks about a level when there are no closes to go by", () => {
    expect(checkCloses([idea(ccj, "CCJ closes below $45")], new Map()).ask).toHaveLength(1);
  });
});
