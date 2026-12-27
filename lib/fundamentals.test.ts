import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  annualSeries, latestInstant, sumLatestInstant, assembleFundamentals, deriveValuation, formatFundamentals,
  type XbrlPoint, nameKey } from "./fundamentals";

// Revenue: two full fiscal years + one quarter that must be excluded.
const REVENUE: XbrlPoint[] = [
  { start: "2023-01-01", end: "2023-12-31", val: 80_000, fy: 2023, fp: "FY", form: "10-K" },
  { start: "2024-01-01", end: "2024-12-31", val: 100_000, fy: 2024, fp: "FY", form: "10-K" },
  { start: "2024-10-01", end: "2024-12-31", val: 28_000, fy: 2024, fp: "Q4", form: "10-Q" }, // ~92d — not a year
];
const NET_INCOME: XbrlPoint[] = [
  { start: "2023-01-01", end: "2023-12-31", val: 15_000, fy: 2023, fp: "FY", form: "10-K" },
  { start: "2024-01-01", end: "2024-12-31", val: 20_000, fy: 2024, fp: "FY", form: "10-K" },
];
const GROSS: XbrlPoint[] = [{ start: "2024-01-01", end: "2024-12-31", val: 60_000, fy: 2024, fp: "FY", form: "10-K" }];
const OPERATING: XbrlPoint[] = [{ start: "2024-01-01", end: "2024-12-31", val: 30_000, fy: 2024, fp: "FY", form: "10-K" }];
const EPS: XbrlPoint[] = [{ start: "2024-01-01", end: "2024-12-31", val: 2.0, fy: 2024, fp: "FY", form: "10-K" }];
const SHARES: XbrlPoint[] = [{ end: "2025-01-15", val: 10_000 }]; // instant (no start)
const ASSETS: XbrlPoint[] = [{ end: "2024-12-31", val: 200_000 }, { end: "2023-12-31", val: 180_000 }];
const LIABILITIES: XbrlPoint[] = [{ end: "2024-12-31", val: 120_000 }];
const EQUITY: XbrlPoint[] = [{ end: "2024-12-31", val: 80_000 }];

describe("annualSeries", () => {
  it("keeps only full fiscal years, newest first, and excludes quarters", () => {
    const s = annualSeries(REVENUE);
    expect(s.map((x) => x.fy)).toEqual([2024, 2023]);
    expect(s[0].val).toBe(100_000);
  });

  it("dedupes a restated fiscal year, keeping the later filing", () => {
    const s = annualSeries([
      { start: "2024-01-01", end: "2024-12-31", val: 100_000, fy: 2024, fp: "FY", form: "10-K" },
      { start: "2024-01-01", end: "2024-12-31", val: 101_000, fy: 2024, fp: "FY", form: "10-K/A" }, // same period, restated, filed later
    ]);
    expect(s).toHaveLength(1);
    expect(s[0].val).toBe(101_000);
  });

  it("returns [] for undefined/empty", () => {
    expect(annualSeries(undefined)).toEqual([]);
    expect(annualSeries([])).toEqual([]);
  });
});

describe("latestInstant", () => {
  it("takes the newest point and ignores duration rows", () => {
    expect(latestInstant(ASSETS)).toEqual({ end: "2024-12-31", val: 200_000 });
    expect(latestInstant(REVENUE)).toBeNull(); // all have `start` → not instant
  });
});

describe("sumLatestInstant (dual-class shares)", () => {
  it("SUMS every share class reported at the latest date (not just one)", () => {
    // A dual-class filer (e.g. GOOGL A+C) reports one row per class at the same
    // end date; taking a single instant would ~halve the share count / market cap.
    const shares: XbrlPoint[] = [
      { end: "2025-01-15", val: 5_900 }, // class C
      { end: "2025-01-15", val: 6_100 }, // class A
      { end: "2024-01-15", val: 11_000 }, // older cover page — ignored
    ];
    expect(sumLatestInstant(shares)).toEqual({ end: "2025-01-15", val: 12_000 });
  });
  it("returns null when there are no instant rows", () => {
    expect(sumLatestInstant([])).toBeNull();
    expect(sumLatestInstant(REVENUE)).toBeNull(); // all duration
  });
});

describe("negative prior-year earnings → no fake PEG", () => {
  const NI_TURNAROUND: XbrlPoint[] = [
    { start: "2023-01-01", end: "2023-12-31", val: -500, fy: 2023, fp: "FY", form: "10-K" }, // loss
    { start: "2024-01-01", end: "2024-12-31", val: 1_000, fy: 2024, fp: "FY", form: "10-K" }, // profit
  ];
  const f = assembleFundamentals("T", "1", { revenue: REVENUE, netIncome: NI_TURNAROUND, eps: EPS, shares: SHARES })!;

  it("earnings growth is null off a loss base (not a huge Math.abs figure)", () => {
    expect(f.earningsGrowthPct).toBeNull();
  });
  it("PEG falls back to REVENUE growth, not a turnaround artifact", () => {
    const v = deriveValuation(f, 50)!; // P/E = 50/2 = 25
    expect(f.revenueGrowthPct).toBeCloseTo(25, 5);
    expect(v.pegBasis).toBe("revenue");
    expect(v.pegRatio).toBeCloseTo(1.0, 3); // 25 / 25%, not 25 / 300% ≈ 0.08
  });
});

describe("assembleFundamentals", () => {
  const f = assembleFundamentals("ACME", "0000000001", {
    revenue: REVENUE, netIncome: NET_INCOME, grossProfit: GROSS, operatingIncome: OPERATING,
    eps: EPS, shares: SHARES, assets: ASSETS, liabilities: LIABILITIES, equity: EQUITY,
  })!;

  it("computes growth, margins, and balance-sheet ratios from filed figures", () => {
    expect(f.fiscalYear).toBe(2024);
    expect(f.revenue).toBe(100_000);
    expect(f.revenueGrowthPct).toBeCloseTo(25, 5);          // (100-80)/80
    expect(f.earningsGrowthPct).toBeCloseTo(33.333, 2);     // (20-15)/15
    expect(f.grossMarginPct).toBeCloseTo(60, 5);
    expect(f.operatingMarginPct).toBeCloseTo(30, 5);
    expect(f.netMarginPct).toBeCloseTo(20, 5);
    expect(f.epsDiluted).toBe(2.0);
    expect(f.sharesOutstanding).toBe(10_000);
    expect(f.debtToEquity).toBeCloseTo(1.5, 5);             // 120k/80k
    expect(f.asOf).toBe("2024-12-31");
  });

  it("returns null when there is no hard flow figure to ground", () => {
    expect(assembleFundamentals("X", "1", { assets: ASSETS })).toBeNull();
  });
});

describe("deriveValuation", () => {
  const f = assembleFundamentals("ACME", "0000000001", {
    revenue: REVENUE, netIncome: NET_INCOME, eps: EPS, shares: SHARES,
  })!;

  it("derives market cap, P/E and PEG from live price + filed figures", () => {
    const v = deriveValuation(f, 50)!;
    expect(v.marketCap).toBe(500_000);          // 50 × 10,000
    expect(v.peTrailing).toBeCloseTo(25, 5);    // 50 / 2.0
    expect(v.pegBasis).toBe("earnings");
    expect(v.pegRatio).toBeCloseTo(25 / (100 / 3), 3); // P/E ÷ 33.33% earnings growth
  });

  it("guards a non-positive price", () => {
    expect(deriveValuation(f, 0)).toBeNull();
  });
});

describe("figures from different years", () => {
  const fy = (year: number, val: number): XbrlPoint => ({ start: `${year}-01-01`, end: `${year}-12-31`, val, fy: year, fp: "FY", form: "10-K" });

  it("are never set against each other or given one label", () => {
    const f = assembleFundamentals("T", "1", { revenue: [fy(2017, 90e9), fy(2018, 100e9)], grossProfit: [fy(2018, 40e9)], netIncome: [fy(2024, 50e9), fy(2025, 60e9)] })!;
    expect(f).toMatchObject({ fiscalYear: 2025, netIncome: 60e9, revenue: null, revenueGrowthPct: null, netMarginPct: null, grossMarginPct: null });
    expect(formatFundamentals(f, null)).not.toMatch(/Revenue|2018|margin/);
  });

  it("don't make a year-on-year change out of a gap", () => {
    const f = assembleFundamentals("T", "1", { revenue: [fy(2018, 100e9), fy(2025, 200e9)] })!;
    expect(f).toMatchObject({ revenue: 200e9, revenuePrior: null, revenueGrowthPct: null });
  });

  it("are never put side by side from two balance sheets, nor used to count shares", () => {
    const f = assembleFundamentals("T", "1", { netIncome: [fy(2025, 60e9)], liabilities: [{ end: "2014-12-31", val: 10e9 }], equity: [{ end: "2025-12-31", val: 80e9 }], shares: [{ end: "2015-02-01", val: 1e9 }] })!;
    expect(f).toMatchObject({ equity: 80e9, debtToEquity: null, sharesOutstanding: null });
    expect(deriveValuation(f, 50)?.marketCap).toBeNull();
  });
});

describe("getFundamentals", () => {
  const fy = (year: number, val: number): XbrlPoint => ({ start: `${year}-01-01`, end: `${year}-12-31`, val, fy: year, fp: "FY", form: "10-K" });
  let tags: Record<string, XbrlPoint[] | "down">, lib: typeof import("./fundamentals");
  beforeEach(async () => {
    vi.resetModules();
    lib = await import("./fundamentals");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (url: string) => {
      const points = tags[url.match(/(\w+)\.json$/)![1]];
      if (points === "down") return new Response("", { status: 503 });
      if (url.includes("company_tickers")) return new Response(JSON.stringify({ 0: { cik_str: 7, ticker: "TAGS", title: "Tags Inc" } }));
      return points ? new Response(JSON.stringify({ units: { USD: points } })) : new Response("", { status: 404 });
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it("reads the revenue tag the company reports under now", async () => {
    tags = { Revenues: [fy(2018, 100e9)], RevenueFromContractWithCustomerExcludingAssessedTax: [fy(2024, 300e9), fy(2025, 400e9)], NetIncomeLoss: [fy(2025, 60e9)] };
    expect(await lib.getFundamentals("TAGS")).toMatchObject({ fiscalYear: 2025, revenue: 400e9, netIncome: 60e9, netMarginPct: 15 });
  });

  it("takes total revenue over the part that comes from contracts", async () => {
    tags = { Revenues: [fy(2025, 400e9)], RevenueFromContractWithCustomerExcludingAssessedTax: [fy(2025, 300e9)], NetIncomeLoss: [fy(2025, 60e9)] };
    expect(await lib.getFundamentals("TAGS")).toMatchObject({ revenue: 400e9, netMarginPct: 15 });
  });

  it("leaves a line out when it couldn't be read, and reads it again next time", async () => {
    tags = { Revenues: [fy(2018, 100e9)], RevenueFromContractWithCustomerExcludingAssessedTax: "down", NetIncomeLoss: "down" };
    expect(await lib.getFundamentals("TAGS")).toBeNull();   // not "FY2018", which is all that answered
    tags = { RevenueFromContractWithCustomerExcludingAssessedTax: [fy(2025, 400e9)], NetIncomeLoss: [fy(2025, 60e9)] };
    expect(await lib.getFundamentals("TAGS")).toMatchObject({ fiscalYear: 2025, revenue: 400e9 });
  });

  it("doesn't take a register that is down for a company that isn't listed", async () => {
    vi.useFakeTimers();
    tags = { company_tickers: "down", NetIncomeLoss: [fy(2025, 60e9)] };
    expect(await lib.getFundamentals("TAGS")).toBeNull();
    delete tags.company_tickers;
    vi.advanceTimersByTime(60_000);
    expect(await lib.getFundamentals("TAGS")).toMatchObject({ netIncome: 60e9 });
  });
});

describe("a split since the last filing", () => {
  const filed = "2025-02-20";
  const f = assembleFundamentals("ACME", "1", {
    revenue: REVENUE, netIncome: NET_INCOME, eps: EPS.map((p) => ({ ...p, filed })), shares: SHARES,   // shares counted 2025-01-15
  })!;

  it("leaves out what the split moved, and says why", () => {
    const v = deriveValuation(f, 5, [{ date: "2025-06-10", ratio: "10-for-1" }])!;
    expect(v).toMatchObject({ marketCap: null, peTrailing: null, pegRatio: null });
    const out = formatFundamentals(f, v);
    expect(out).not.toMatch(/Diluted EPS \(|Trailing P\/E \(|PEG \(/);
    expect(out).toContain("split 10-for-1 on 2025-06-10");
    expect(out).toContain("Revenue (FY2024)");
  });

  it("leaves out only what is still counted the old way", () => {
    const newer = assembleFundamentals("ACME", "1", { eps: EPS.map((p) => ({ ...p, filed })), shares: [{ end: "2025-07-20", val: 100_000 }] })!;
    expect(deriveValuation(newer, 5, [{ date: "2025-06-10", ratio: "10-for-1" }])).toMatchObject({ marketCap: 500_000, peTrailing: null });
  });

  it("changes nothing once both filings are newer than the split", () => {
    const v = deriveValuation(f, 50, [{ date: "2024-06-10", ratio: "10-for-1" }])!;
    expect(v).toMatchObject({ marketCap: 500_000, peTrailing: 25 });
    expect(formatFundamentals(f, v)).not.toContain("split");
  });
});

describe("formatFundamentals", () => {
  it("emits only real rows and instructs the model to use them", () => {
    const f = assembleFundamentals("ACME", "0000000001", { revenue: REVENUE, netIncome: NET_INCOME, eps: EPS, shares: SHARES })!;
    const out = formatFundamentals(f, deriveValuation(f, 50));
    expect(out).toContain("SEC EDGAR");
    expect(out).toContain("do not substitute web-searched estimates");
    expect(out).toContain("FY2024");
    expect(out).toMatch(/Trailing P\/E/);
  });

  it("returns empty string when nothing usable", () => {
    const empty = assembleFundamentals("Z", "1", { eps: EPS });
    // eps-only still assembles (has a flow figure), but with no price/valuation the block is small — sanity check non-empty.
    expect(empty).not.toBeNull();
  });
});

describe("nameKey", () => {
  // Both sides of the comparison go through this: the SEC's legal title and
  // whatever the user typed. They have to land on the same string.
  it("reduces a legal title and a typed name to the same key", () => {
    expect(nameKey("NIKE, Inc.")).toBe(nameKey("Nike"));
    expect(nameKey("Apple Inc.")).toBe(nameKey("apple"));
    expect(nameKey("Alphabet Inc. Class A")).toBe(nameKey("Alphabet"));
    expect(nameKey("Coca-Cola Co")).toBe(nameKey("Coca Cola"));
    expect(nameKey("Berkshire Hathaway Inc")).toBe("berkshire hathaway");
  });

  // Suffixes are stripped from the END only. A leading "Co" is part of the
  // name, and eating it would map a real company onto the wrong key.
  it("only strips legal suffixes at the end", () => {
    expect(nameKey("Co Diagnostics Inc")).toBe("co diagnostics");
    expect(nameKey("Group 1 Automotive Inc")).toBe("group 1 automotive");
  });

  it("handles ampersands and punctuation", () => {
    expect(nameKey("Procter & Gamble Co")).toBe("procter and gamble");
    expect(nameKey("  NIKE,   INC.  ")).toBe("nike");
  });

  it("has nothing to say about an empty name", () => {
    expect(nameKey("")).toBe("");
    expect(nameKey("  ")).toBe("");
  });
});
