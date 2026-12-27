import { describe, it, expect } from "vitest";
import { companyName, matchCompanies, namesLead, type Company } from "./companies";

describe("companyName", () => {
  it("writes the register's names the way people do", () => {
    const cases: [string, string, string][] = [
      ["NVIDIA CORP", "NVDA", "Nvidia"], ["Apple Inc.", "AAPL", "Apple"], ["AMAZON COM INC", "AMZN", "Amazon.com"],
      ["AT&T INC.", "T", "AT&T"], ["Coca-Cola Co", "KO", "Coca-Cola"], ["COCA COLA CO", "KO", "Coca Cola"], ["JPMORGAN CHASE & CO", "JPM", "JPMorgan Chase"],
      ["Merck & Co., Inc.", "MRK", "Merck"], ["ASML HOLDING NV", "ASML", "ASML Holding"], ["HSBC HOLDINGS PLC", "HSBC", "HSBC Holdings"],
      ["META PLATFORMS, INC.", "META", "Meta Platforms"], ["KLA CORP", "KLAC", "KLA"], ["BANK OF AMERICA CORP /DE/", "BAC", "Bank of America"],
      ["SPDR S&P 500 ETF TRUST", "SPY", "SPDR S&P 500 ETF Trust"], ["NEW YORK TIMES CO", "NYT", "New York Times"], ["SAP SE", "SAP", "SAP"],
      ["FREEPORT-MCMORAN INC", "FCX", "Freeport-McMoRan"], ["MCKESSON CORP", "MCK", "McKesson"],
    ];
    for (const [title, sym, name] of cases) expect(companyName(title, sym)).toBe(name);
  });
});

const LIST: Company[] = [
  { symbol: "NVDA", name: "Nvidia" }, { symbol: "AAPL", name: "Apple" }, { symbol: "MSFT", name: "Microsoft" },
  { symbol: "GOOGL", name: "Alphabet" }, { symbol: "GOOG", name: "Alphabet" }, { symbol: "NKE", name: "Nike" },
  { symbol: "F", name: "Ford Motor" }, { symbol: "TNGX", name: "Tango Therapeutics" }, { symbol: "APLE", name: "Apple Hospitality REIT" },
  { symbol: "LUV", name: "Southwest Airlines" },
];
const syms = (q: string) => matchCompanies(LIST, q).map((c) => c.symbol);

describe("matchCompanies", () => {
  it("finds a company by name, largest first, once per company", () => {
    expect(syms("nike")).toEqual(["NKE"]);
    expect(syms("apple")).toEqual(["AAPL", "APLE"]);
    expect(syms("alph")).toEqual(["GOOGL"]);
    expect(syms("airlines")).toEqual(["LUV"]);
  });
  it("puts an exact ticker first, whichever share class was typed", () => {
    expect(syms("goog")).toEqual(["GOOG"]);
    expect(syms("f")[0]).toBe("F");
    expect(syms("")).toEqual([]);
  });
});

describe("namesLead", () => {
  const lead = (q: string) => namesLead(matchCompanies(LIST, q), q);
  it("lets Enter open the company someone named, but never takes over a possible ticker", () => {
    expect(lead("nike")).toBe(true);
    expect(lead("ford")).toBe(true);
    expect(lead("micro")).toBe(true);
    expect(lead("googl")).toBe(false);
    expect(lead("tan")).toBe(false);
    expect(lead("NVDA")).toBe(false);
    expect(lead("zzzz")).toBe(false);
  });
});
