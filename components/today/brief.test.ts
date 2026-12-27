import { describe, it, expect } from "vitest";
import {
  actOn, ago, briefSymbols, countsLine, fullStop, gist, hasTicker, marketLine, standout, ideaChatContext, sinceFlag, sinceLabel, standing, triggerView,
  briefCost, writtenLabel,
} from "./brief";
import type { Idea, PriceSeries, TapeItem } from "@/lib/marketTypes";

const idea = (over: Partial<Idea> = {}): Idea => ({
  id: "1", name: "Cameco", symbol: "CCJ", ticker: "CCJ", cls: "Equity / Stock", horizon: "12 months", verb: "Accumulate", hook: "utilities are signing again",
  thesis: "T.", signals: ["a", "b"], target: "", confirm: "c", kill: "k", status: "standing", firstFlagged: "2026-12-17", run: 4, ...over,
});
const series = (closes: [string, number][], over: Partial<PriceSeries> = {}): PriceSeries => ({
  symbol: "CCJ", priced: "CCJ", label: "Cameco", kind: "equity", unit: "$", decimals: 2, points: closes.map(([d, c]) => ({ d, c })),
  last: closes[closes.length - 1][1], change: null, changePct: null, asOf: closes[closes.length - 1][0], live: false, source: "t", usual: null, ...over,
});

describe("sinceFlag", () => {
  const s = series([["2026-12-16", 95], ["2026-12-17", 100], ["2026-12-18", 104], ["2026-12-21", 110]]);

  it("measures from the close on the day it was flagged", () => {
    expect(sinceFlag(idea(), s)).toMatchObject({ from: 100, date: "2026-12-17" });
    expect(sinceFlag(idea(), s)!.pct).toBeCloseTo(10);
  });

  it("uses the last close before a weekend flag", () => {
    expect(sinceFlag(idea({ firstFlagged: "2026-12-20" }), s)).toMatchObject({ from: 104, date: "2026-12-18" });
  });

  it("says nothing when no session has closed since: 0.0% would read as 'it went nowhere'", () => {
    expect(sinceFlag(idea({ firstFlagged: "2026-12-21" }), s)).toBeNull();
    expect(sinceFlag(idea({ firstFlagged: "2026-12-22" }), s)).toBeNull();
  });

  it("does measure a live price against the same day's close", () => {
    expect(sinceFlag(idea({ firstFlagged: "2026-12-21" }), { ...s, last: 121, live: true })!.pct).toBeCloseTo(10);
  });

  it("returns null when history starts after the flag, or there is no price", () => {
    expect(sinceFlag(idea({ firstFlagged: "2026-01-02" }), s)).toBeNull();
    expect(sinceFlag(idea(), null)).toBeNull();
  });
});

describe("standing", () => {
  it("says new, how long, or what it was", () => {
    expect(standing(idea({ status: "new", run: 1 }))).toBe("New");
    expect(standing(idea({ run: 4 }))).toBe("Day 4");
    expect(standing(idea({ status: "changed", prevVerb: "Watch" }))).toBe("Was Watch");
    expect(standing(idea({ status: "changed", prevVerb: undefined, run: 1 }))).toBe("Day 2");
  });
});

describe("what changed", () => {
  it("counts only what is there", () => {
    expect(countsLine({ newCount: 1, standingCount: 0 })).toBe("1 new idea");
    expect(countsLine({ newCount: 2, standingCount: 3 }, 1)).toBe("2 new ideas, 1 changed, 3 still standing");
    expect(countsLine({ newCount: 0, standingCount: 0 })).toBe("");
  });

  it("names the brief it compares with by how a reader would say it", () => {
    const now = new Date("2026-12-22T09:00:00").getTime();
    expect(sinceLabel("2026-12-22", now)).toBe("this morning’s brief");
    expect(sinceLabel("2026-12-21", now)).toBe("yesterday’s brief");
    expect(sinceLabel("2026-12-18", now)).toBe("Friday’s brief");
    expect(sinceLabel("2026-12-11", now)).toBe("the Dec 11 brief");
    expect(sinceLabel("nonsense", now)).toBe("the last brief");
  });
});

describe("the market in one line", () => {
  // Ten quiet days, then today: `usual` is the ordinary day's move in percent.
  const tape = (label: string, change: number | null, usual: number, over: Partial<TapeItem> = {}): TapeItem => ({
    key: label.toLowerCase(), label, symbol: label === "S&P 500" ? "^GSPC" : label, change, changeUnit: "%",
    spark: Array.from({ length: 12 }, (_, i) => 100 * (1 + (i % 2 ? usual / 100 : 0))), ...over,
  } as TapeItem);

  it("leads with what moved most for itself, then says what stocks did", () => {
    expect(marketLine([tape("S&P 500", 0.2, 0.5), tape("Brent", 3.7, 1), tape("Bitcoin", 4, 3)])).toBe("Brent jumped 3.7%. Stocks barely moved.");
    expect(marketLine([tape("S&P 500", -1.2, 1), tape("Gold", -2.9, 0.8)])).toBe("Gold dropped 2.9%. Stocks fell 1.2%.");
  });
  it("is only about stocks when nothing else stands out, and silent without them", () => {
    expect(marketLine([tape("S&P 500", 0.6, 0.5), tape("Gold", 0.3, 0.8)])).toBe("Stocks rose 0.6%.");
    expect(marketLine([tape("Brent", 3.7, 1)])).toBeNull();
    expect(marketLine([tape("S&P 500", null, 0.5)])).toBeNull();
  });
  it("never leads with the fear gauge, which always moves more than anything", () => {
    expect(standout([tape("VIX", 12, 1), tape("Brent", 2, 1)])?.label).toBe("Brent");
  });
});

describe("the line on a card", () => {
  it("is a whole sentence: capital first, full stop last", () => {
    expect(gist({ hook: "utilities are signing contracts again", thesis: "T." })).toBe("Utilities are signing contracts again.");
    expect(gist({ hook: "too short", thesis: "Ships take the long way round. Rates follow." })).toBe("Ships take the long way round.");
    expect(fullStop("is it over?")).toBe("Is it over?");
    expect(fullStop("they said “enough.”")).toBe("They said “enough.”");
    expect(fullStop("  ")).toBe("");
  });
});

describe("tickers", () => {
  it("treats a dash as no ticker, and falls back to the name", () => {
    expect(hasTicker({ ticker: "—" })).toBe(false);
    expect(hasTicker({ ticker: " " })).toBe(false);
    expect(actOn(idea({ ticker: "", symbol: null, name: "A grid-equipment maker" }))).toBe("A grid-equipment maker");
    expect(actOn(idea())).toBe("CCJ");
  });

  it("asks for each symbol once and skips ideas without one", () => {
    expect(briefSymbols({ items: [idea(), idea(), idea({ symbol: null }), idea({ symbol: "FRO" })] } as never)).toEqual(["CCJ", "FRO"]);
    expect(briefSymbols(null)).toEqual([]);
  });
});

describe("triggerView", () => {
  it("makes a breached stop the loud one", () => {
    expect(triggerView({ kind: "stop", label: "stop breached" })).toMatchObject({ tone: "neg", title: "Stop breached" });
    expect(triggerView({ kind: "stop", label: "stop breached (above)" }).body).toMatch(/above/);
    expect(triggerView({ kind: "target", label: "target reached" }).tone).toBe("pos");
    expect(triggerView({ kind: "entry", label: "in entry range" }).tone).toBe("info");
  });
});

describe("ago", () => {
  const now = Date.parse("2026-10-11T12:00:00Z");
  it("formats compactly against an explicit clock", () => {
    expect(ago("2026-10-11T11:59:30Z", now)).toBe("just now");
    expect(ago("2026-10-11T11:15:00Z", now)).toBe("45m ago");
    expect(ago("2026-10-11T07:00:00Z", now)).toBe("5h ago");
    expect(ago("2026-10-09T12:00:00Z", now)).toBe("2d ago");
  });
  it("says nothing without a time or a clock", () => {
    expect(ago(null, now)).toBeNull();
    expect(ago("2026-10-11T07:00:00Z", 0)).toBeNull();
    expect(ago("not a date", now)).toBeNull();
  });
});

describe("ideaChatContext", () => {
  it("grounds the chat in what the page says", () => {
    const c = ideaChatContext(idea());
    expect(c).toMatchObject({ kind: "asset", asset: "CCJ", cls: "Equity / Stock", title: "CCJ", sub: "today's brief" });
    expect(c.notes).toContain("Thesis: T.");
    expect(c.notes).toContain("Kill: k");
  });
});

describe("writtenLabel", () => {
  const now = new Date("2026-12-27T08:00:00").getTime();
  const at = (t: string) => ({ briefDate: t.slice(0, 10), generatedAt: new Date(t).toISOString() });
  it("says nothing for a brief written today", () => {
    expect(writtenLabel(at("2026-12-27T06:10:00"), now)).toBeNull();
    expect(writtenLabel({ briefDate: "2026-12-27", generatedAt: null }, now)).toBeNull();
    expect(writtenLabel(null, now)).toBeNull();
  });
  it("names last night, and any older day by its date", () => {
    expect(writtenLabel(at("2026-12-26T21:02:00"), now)).toMatch(/^Written yesterday at 9:02/);
    expect(writtenLabel({ briefDate: "2026-12-26", generatedAt: null }, now)).toBe("Written yesterday");
    expect(writtenLabel(at("2026-12-18T21:02:00"), now)).toMatch(/^Written Friday, (December 18|18 December)/);
  });
});

describe("briefCost", () => {
  it("says what a new brief uses, and nothing when briefs aren't counted", () => {
    expect(briefCost(4)).toBe("Uses 1 of the 4 new briefs you have left this month.");
    expect(briefCost(1)).toBe("Uses the last new brief you have this month.");
    expect(briefCost(null)).toBe("");
  });
});
