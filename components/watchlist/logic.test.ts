// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  checkAllPlan, classFilters, classShort, closePhrase, formatDay, guessClass, headerLine, isStale, lastMove, leanWord,
  nameOf, newestCheck, nightlyLine, oneRefreshHint, parseMovePct, pickSymbol, plural, priceKey, readSort, sameThing,
  secondLabel, sortRows, writeSort, type NameRow,
} from "./logic";

const row = (symbol: string, over: Partial<NameRow> = {}): NameRow => ({ id: `id-${symbol}`, symbol, asset_class: "Equity / Stock", ...over });
const syms = (rows: NameRow[]) => rows.map((r) => r.symbol);

afterEach(() => window.localStorage.clear());

describe("sorting", () => {
  const moves: Record<string, number | null> = { AAA: 0.4, BBB: -6.2, CCC: 3.1, DDD: null };
  const rows = [row("DDD", { created_at: "2026-12-04" }), row("AAA", { created_at: "2026-12-01" }), row("CCC", { created_at: "2026-12-03" }), row("BBB", { created_at: "2026-12-02" })];
  const by = (r: NameRow) => moves[r.symbol];

  it("puts the biggest move first in either direction, and names without a price last", () => {
    expect(syms(sortRows(rows, "move", by))).toEqual(["BBB", "CCC", "AAA", "DDD"]);
  });
  it("keeps a flat name above one with no price, and never trusts a bad number", () => {
    const m: Record<string, number> = { AAA: 0, CCC: NaN };
    expect(syms(sortRows([row("CCC"), row("BBB"), row("AAA")], "move", (r) => m[r.symbol]))).toEqual(["AAA", "BBB", "CCC"]);
  });
  it("sorts A to Z by the name on screen, not the provider's code", () => {
    const mixed = [row("NVDA"), row("HG=F", { asset_class: "Commodity" }), row("aapl"), row("BTC", { asset_class: "Crypto" })];
    expect(sortRows(mixed, "name", by).map(nameOf)).toEqual(["aapl", "Bitcoin", "Copper", "NVDA"]);
  });
  it("puts a name just added at the top of Newest, before the server has dated it", () => {
    expect(syms(sortRows([...rows, row("NEW", { id: "tmp-NEW" })], "newest", by))).toEqual(["NEW", "DDD", "CCC", "BBB", "AAA"]);
  });
  it("leaves the list it was given alone", () => {
    const before = syms(rows);
    sortRows(rows, "name", by);
    expect(syms(rows)).toEqual(before);
  });
});

describe("the remembered order", () => {
  it("round-trips, and falls back to biggest move for anything unknown", () => {
    expect(readSort()).toBe("move");
    writeSort("newest");
    expect(readSort()).toBe("newest");
    window.localStorage.setItem("bacon.watchlist.sort", "sideways");
    expect(readSort()).toBe("move");
  });
  it("still works when storage is blocked", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    try {
      expect(readSort()).toBe("move");
      expect(() => writeSort("name")).not.toThrow();
    } finally { get.mockRestore(); set.mockRestore(); }
  });
});

describe("classFilters", () => {
  const stocks = (n: number) => Array.from({ length: n }, (_, i) => row(`S${i}`));
  it("needs both eight names and two classes", () => {
    expect(classFilters([...stocks(6), row("BTC", { asset_class: "Crypto" })])).toEqual([]);
    expect(classFilters(stocks(12))).toEqual([]);
    expect(classFilters([...stocks(7), row("BTC", { asset_class: "Crypto" })])).toEqual([
      { value: "Equity / Stock", label: "Stocks", count: 7 },
      { value: "Crypto", label: "Crypto", count: 1 },
    ]);
  });
});

describe("checkAllPlan", () => {
  const rows = [row("A", { last_scan_at: "2026-12-20" }), row("B", { last_scan_at: null }), row("C", { last_scan_at: "2026-12-18" })];
  it("covers every saved name while there are refreshes for them", () => {
    expect(checkAllPlan(rows, 40)).toMatchObject({ label: "Check the news", targets: { length: 3 } });
    expect(checkAllPlan(rows, null)).toMatchObject({ label: "Check the news", targets: { length: 3 } });
  });
  it("with too few left, covers the ones checked longest ago and says so", () => {
    const p = checkAllPlan(rows, 2);
    expect(p.targets.map((r) => r.symbol)).toEqual(["B", "C"]);
    expect(p.label).toBe("Check the news on 2 of 3");
  });
  it("never spends on a name the server hasn't saved, or on nothing", () => {
    expect(checkAllPlan([...rows, row("N", { id: "tmp-N" })], 40).targets).toHaveLength(3);
    expect(checkAllPlan(rows, 0).targets).toEqual([]);
  });
});

describe("what a name is called", () => {
  it("never shows a provider code", () => {
    expect(nameOf({ symbol: "HG=F", asset_class: "Commodity" })).toBe("Copper");
    expect(nameOf({ symbol: "BTC", asset_class: "Crypto" })).toBe("Bitcoin");
    expect(nameOf({ symbol: "NVDA", asset_class: "Equity / Stock" })).toBe("NVDA");
  });
  it("adds a second label only when it says something new", () => {
    expect(secondLabel("BTC", "Crypto", { label: "Bitcoin" })).toBe("BTC");
    expect(secondLabel("HG=F", "Commodity", { label: "Copper" })).toBe("Commodity");
    expect(secondLabel("SPY", "ETF / Fund", null)).toBe("ETF");
    expect(secondLabel("NVDA", "Equity / Stock", { label: "NVDA" })).toBeNull();
    expect(secondLabel("BRK.B", "Equity / Stock", { label: "BRK-B" })).toBeNull();
    expect(secondLabel("NVDA", "Equity / Stock", { label: "Nvidia" })).toBe("Nvidia");
  });
  it("knows one instrument under several spellings", () => {
    expect(sameThing("HG", "Commodity")).toBe(sameThing("HG=F", "Commodity"));
    expect(sameThing("HG", "Equity / Stock")).not.toBe(sameThing("HG=F", "Commodity"));
    expect(sameThing("zzzz", "Equity / Stock")).toBe(sameThing("ZZZZ"));
  });
  it("prices ambiguous letters as the class that was chosen", () => {
    expect(priceKey("HG", "Commodity")).toBe("HG=F");
    expect(priceKey("NVDA", "Equity / Stock")).toBe("NVDA");
  });
});

describe("lastMove", () => {
  it("moves a yield in points and everything else in percent", () => {
    expect(lastMove({ kind: "rate", change: 0.04, changePct: 0.98 })).toEqual({ value: 0.04, unit: "pt" });
    expect(lastMove({ kind: "equity", change: 3, changePct: 1.7 })).toEqual({ value: 1.7, unit: "%" });
  });
});

describe("the header line", () => {
  const clock = { closeLabel: "Friday’s close" };
  it("says how many, when the prices are from and when the news was checked, once", () => {
    expect(headerLine({ loaded: true, failed: false, count: 8, clock, checked: "6h ago" })).toBe("8 names. Prices: Friday’s close. News checked 6h ago.");
  });
  it("leaves out what it doesn't know", () => {
    expect(headerLine({ loaded: true, failed: false, count: 1, clock: null, checked: null })).toBe("1 name.");
    expect(headerLine({ loaded: true, failed: true, count: 0, clock, checked: null })).not.toMatch(/Nothing/);
    expect(headerLine({ loaded: false, failed: false, count: 0, clock, checked: null })).toBe("Loading your names");
  });
  it("claims no date for prices that didn't arrive", () => {
    expect(headerLine({ loaded: true, failed: false, count: 8, clock, checked: null, noPrices: true })).toBe("8 names. No prices right now.");
  });
  it("lower-cases only the day words", () => {
    expect(closePhrase({ closeLabel: "Yesterday’s close" })).toBe("yesterday’s close");
    expect(closePhrase(clock)).toBe("Friday’s close");
  });
  it("finds the newest check", () => {
    expect(newestCheck([row("A", { last_scan_at: "2026-12-20" }), row("B", { last_scan_at: "2026-12-21" }), row("C")])).toBe("2026-12-21");
    expect(newestCheck([row("A")])).toBeNull();
  });
});

describe("nightlyLine", () => {
  it("promises only what the nightly run does", () => {
    expect(nightlyLine(4, true, true)).toMatch(/every night/);
    expect(nightlyLine(8, true, true)).toMatch(/six names a night/);
    expect(nightlyLine(8, true, false)).toMatch(/off/);
    expect(nightlyLine(3, false, true)).toMatch(/when you ask/);
    expect(nightlyLine(3, true, null)).toBeNull();
  });
});

describe("small helpers", () => {
  it("names each stance, and never guesses one before the first read", () => {
    expect(leanWord("constructive")).toBe("Positive");
    expect(leanWord("limited-data")).toBe("Limited data");
    expect(leanWord(null)).toBeNull();
    expect(leanWord("something else")).toBeNull();
  });
  it("shortens stored classes", () => {
    expect(classShort("Equity / Stock")).toBe("Stock");
    expect(classShort("FX / Currency pair")).toBe("Currency");
    expect(classShort("Something new")).toBe("Something new");
  });
  it("guesses the obvious classes", () => {
    for (const [q, cls] of [["nvda", "Equity / Stock"], ["BTC", "Crypto"], ["eth/usd", "Crypto"], ["EUR/USD", "FX / Currency pair"], ["SPY", "ETF / Fund"], ["gold", "Commodity"], ["US10Y", "Bond / Rates"], ["", "Equity / Stock"]]) {
      expect(guessClass(q)).toBe(cls);
    }
  });
  it("reads provider move strings", () => {
    expect(parseMovePct("+8.2%")).toBe(8.2);
    expect(parseMovePct("−1.5%")).toBe(-1.5);
    expect(parseMovePct("▼ 2.0%")).toBe(-2);
    expect(parseMovePct("n/a")).toBeNull();
    expect(parseMovePct(null)).toBeNull();
  });
  it("tracks a pick by ticker, or by name when it has none", () => {
    expect(pickSymbol("TSM", "Taiwan Semiconductor")).toBe("TSM");
    expect(pickSymbol("—", "Copper")).toBe("Copper");
  });
  it("states the cost of a single check", () => {
    expect(oneRefreshHint(9)).toBe("Uses 1 refresh. 9 left this month.");
    expect(oneRefreshHint(0)).toBe("No refreshes left this month.");
    expect(oneRefreshHint(null)).toBe("Uses 1 refresh.");
    expect(oneRefreshHint(4, "deep")).toBe("Uses 1 pressure test. 4 left this month.");
  });
  it("treats never-loaded as not stale, and five minutes as stale", () => {
    expect(isStale(0, 10_000_000)).toBe(false);
    expect(isStale(1_000, 1_000 + 5 * 60_000 + 1)).toBe(true);
  });
  it("pluralises, and formats days without time zone drift", () => {
    expect(plural(1, "name")).toBe("1 name");
    expect(plural(2, "refresh", "refreshes")).toBe("2 refreshes");
    expect(formatDay("2026-01-01")).toBe("Jan 1, 2026");
  });
});
