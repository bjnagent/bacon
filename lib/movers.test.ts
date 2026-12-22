import { describe, it, expect } from "vitest";
import { isOrdinaryShare, isTradeableMover, parseAlphaMovers, parseYahooScreener, pickMovers, type Mover } from "./movers";

const m = (p: Partial<Mover>): Mover => ({ ticker: "FRO", price: "24.10", changePct: "4.2%", volume: "3100000", ...p });

describe("isOrdinaryShare", () => {
  it.each(["FRO", "F", "NVDA", "GOOGL", "BRK.B", "BRK-B", "BF.A"])("keeps %s", (s) => expect(isOrdinaryShare(s)).toBe(true));
  // The first five are what "real gainers today" was made of in production.
  it.each(["GIXXR", "YICCW", "SBXE+", "BRLSW", "ACHR+", "ABCDU", "BAC-PL", "XYZ-WT", "XYZ-UN", "XYZ=", "XYZ.WS", "BBBYQ", "7203.T", "^GSPC", ""])("drops %s", (s) => expect(isOrdinaryShare(s)).toBe(false));
});

describe("isTradeableMover", () => {
  it("keeps a real move in a liquid name", () => expect(isTradeableMover(m({}))).toBe(true));
  it.each([
    ["under $5", { price: "0.12" }],
    ["no volume", { volume: "0" }],
    ["a volume the provider left out", { volume: undefined }],
    ["too little money changing hands", { price: "6.00", volume: "210000" }],
    ["a bad print", { changePct: "900.0%" }],
    ["a move that isn't a number", { changePct: "" }],
    ["a price that isn't a number", { price: "" }],
  ] as [string, Partial<Mover>][])("drops %s", (_, p) => expect(isTradeableMover(m(p))).toBe(false));
});

describe("parseYahooScreener", () => {
  const payload = (quotes: unknown) => ({ finance: { result: [{ id: "x", count: 2, quotes }], error: null } });
  const fro = { symbol: "FRO", shortName: "Frontline Plc", quoteType: "EQUITY", regularMarketPrice: 24.1, regularMarketChangePercent: 4.234, regularMarketVolume: 3100000, regularMarketTime: 1797886800 };

  it("reads a quote, dated in New York", () => {
    expect(parseYahooScreener(payload([fro]))).toEqual([{ ticker: "FRO", name: "Frontline Plc", price: "24.10", changePct: "+4.23%", volume: "3100000", source: "Yahoo Finance", asOf: "2026-12-21" }]);
  });
  it("reads the wrapped { raw, fmt } form too", () => {
    const [q] = parseYahooScreener(payload([{ ...fro, regularMarketPrice: { raw: 24.1, fmt: "24.10" }, regularMarketChangePercent: { raw: -4.2, fmt: "-4.20%" }, regularMarketVolume: { raw: 3.1e6, fmt: "3.1M" } }]));
    expect(q).toMatchObject({ price: "24.10", changePct: "-4.20%", volume: "3100000" });
  });
  it("drops funds and anything with a field missing, and keeps the rest", () => {
    const rows = parseYahooScreener(payload([{ ...fro, symbol: "SOXL", quoteType: "ETF" }, { ...fro, symbol: "AAA", regularMarketVolume: undefined }, null, "x", { ...fro, symbol: 7 }, fro]));
    expect(rows.map((r) => r.ticker)).toEqual(["FRO"]);
  });
  it.each([null, {}, { finance: { result: null } }, { finance: { result: [] } }, payload("no"), "<html>"])("is empty for a payload it doesn't recognise (%#)", (x) => expect(parseYahooScreener(x)).toEqual([]));
});

describe("pickMovers", () => {
  it("leaves only what a person can trade from Alpha Vantage's raw list", () => {
    const raw = parseAlphaMovers([
      { ticker: "GIXXR", price: "0.12", change_percentage: "310.2%", volume: "1200" },
      { ticker: "SBXE+", price: "0.04", change_percentage: "150.0%", volume: "0" },
      { ticker: "HALT", price: "8.00", change_percentage: "900.0%", volume: "4000000" },
      { ticker: "NWFL", price: "31.20", change_percentage: "8.1%", volume: "640000" },
    ], "2026-12-21 16:15:59 US/Eastern");
    const { gainers } = pickMovers({ gainers: raw, losers: [], mostActive: [] }, 8);
    expect(gainers).toMatchObject([{ ticker: "NWFL", asOf: "2026-12-21", source: "Alpha Vantage" }]);
  });
  it("lists a name once: a gainer that is also most traded isn't two signals", () => {
    const out = pickMovers({ gainers: [m({})], losers: [], mostActive: [m({}), m({ ticker: "NVDA" })] }, 8);
    expect(out.mostActive.map((x) => x.ticker)).toEqual(["NVDA"]);
  });
  it("respects the limits", () => {
    const many = ["AA", "BB", "CC", "DD", "EE", "FF", "GG"].map((ticker) => m({ ticker }));
    const out = pickMovers({ gainers: many, losers: many.map((x) => ({ ...x, ticker: `${x.ticker}X` })), mostActive: [] }, 6);
    expect(out.gainers).toHaveLength(6);
    expect(out.losers).toHaveLength(5);
  });
});
