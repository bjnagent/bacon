import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanTicker, stooqSupports, closeOnOrBefore, computeRoi, finishedBars, movingAveragesFrom, getDailySeries, type DailySeries, type DailyBar } from "./market";

// Stooq is queried with a hardcoded `.us` market, so a foreign listing there is
// a request that cannot resolve. Skipping it is purely removing failed work —
// anything unrecognised still tries Stooq.
describe("stooqSupports", () => {
  it("keeps US symbols and US share classes on Stooq", () => {
    expect(stooqSupports("AAPL")).toBe(true);
    expect(stooqSupports("SPY")).toBe(true);
    expect(stooqSupports("BRK.B")).toBe(true);   // share class, not an exchange
  });
  it("skips Stooq for foreign listings", () => {
    for (const t of ["0700.HK", "7203.T", "600519.SS", "D05.SI", "RELIANCE.NS", "SHOP.TO", "BHP.AX", "AZN.L"]) {
      expect(stooqSupports(t)).toBe(false);
    }
  });
  it("skips Stooq for crypto pairs and FX", () => {
    expect(stooqSupports("BTC-USD")).toBe(false);
    expect(stooqSupports("EURUSD=X")).toBe(false);
  });
  it("skips Stooq for futures and indices, but not for a dashed share class", () => {
    expect(stooqSupports("HG=F")).toBe(false);
    expect(stooqSupports("^GSPC")).toBe(false);
    expect(stooqSupports("BRK-B")).toBe(true);
  });
});

describe("cleanTicker", () => {
  it("pulls a plausible symbol out of the stored ticker field", () => {
    expect(cleanTicker("MU")).toBe("MU");
    expect(cleanTicker("googl")).toBe("GOOGL");
    expect(cleanTicker("BRK.B")).toBe("BRK.B");
    expect(cleanTicker("ORKA / SPYR")).toBe("ORKA"); // pair → first leg
  });

  // Every one of these used to truncate to something that still RESOLVES —
  // 0700.HK to "HK", 7203.T to "T" (AT&T), SHOP.TO to "SHOP.T" — so a Tokyo or
  // Hong Kong call was graded against a different real instrument, silently.
  it("keeps exchange suffixes intact", () => {
    expect(cleanTicker("0700.HK")).toBe("0700.HK");        // Hong Kong
    expect(cleanTicker("7203.T")).toBe("7203.T");          // Tokyo
    expect(cleanTicker("600519.SS")).toBe("600519.SS");    // Shanghai
    expect(cleanTicker("000001.SZ")).toBe("000001.SZ");    // Shenzhen
    expect(cleanTicker("D05.SI")).toBe("D05.SI");          // Singapore
    expect(cleanTicker("RELIANCE.NS")).toBe("RELIANCE.NS");// India, 8-char root
    expect(cleanTicker("SHOP.TO")).toBe("SHOP.TO");        // Toronto
    expect(cleanTicker("BHP.AX")).toBe("BHP.AX");          // Australia
    expect(cleanTicker("AZN.L")).toBe("AZN.L");            // London
  });

  it("keeps crypto pairs and FX whole", () => {
    expect(cleanTicker("BTC-USD")).toBe("BTC-USD");
    expect(cleanTicker("ETH-USD")).toBe("ETH-USD");
    expect(cleanTicker("EURUSD=X")).toBe("EURUSD=X");
  });

  // "HG=F" used to come back as "HG", which is Hamilton Insurance.
  it("keeps futures, indices and dashed share classes whole", () => {
    expect(cleanTicker("HG=F")).toBe("HG=F");
    expect(cleanTicker("JPY=X")).toBe("JPY=X");
    expect(cleanTicker("^GSPC")).toBe("^GSPC");
    expect(cleanTicker("^TNX")).toBe("^TNX");
    expect(cleanTicker("BRK-B")).toBe("BRK-B");
  });

  it("still takes the first leg out of prose", () => {
    expect(cleanTicker("TYOYY (ADR) / 6976.T (Tokyo)")).toBe("TYOYY");
  });
  it("rejects empties and placeholders", () => {
    expect(cleanTicker("—")).toBeNull();
    expect(cleanTicker("")).toBeNull();
    expect(cleanTicker(null)).toBeNull();
    expect(cleanTicker("123")).toBeNull();
  });
});

// bars are newest-first, mirroring getDailySeries.
const series: DailySeries = { ticker: "TEST", bars: [
  { date: "2026-07-09", close: 120 },
  { date: "2026-07-08", close: 110 },
  { date: "2026-07-04", close: 100 }, // a Saturday-adjacent flag date lands here
  { date: "2026-07-03", close: 95 },
] };

describe("closeOnOrBefore", () => {
  it("returns the exact trading day when present", () => {
    expect(closeOnOrBefore(series, "2026-07-08")?.close).toBe(110);
  });
  it("falls back to the nearest earlier trading day (weekends/holidays)", () => {
    expect(closeOnOrBefore(series, "2026-07-05")?.close).toBe(100); // rolls back to 07-04
  });
  it("returns null when the date predates all history", () => {
    expect(closeOnOrBefore(series, "2026-01-01")).toBeNull();
  });
});

describe("computeRoi", () => {
  it("values a $10K stake at the flag-day close against the latest close", () => {
    const r = computeRoi(series, "2026-07-04", 10_000);
    expect(r).not.toBeNull();
    expect(r!.entryClose).toBe(100);
    expect(r!.asOfClose).toBe(120);
    expect(r!.value).toBeCloseTo(12_000, 6); // 10k * 120/100
    expect(r!.roiPct).toBeCloseTo(20, 6);
  });
  it("returns null when the flag date has no reachable price", () => {
    expect(computeRoi(series, "2026-01-01", 10_000)).toBeNull();
  });
});

// newest-first synthetic bars (index 0 = latest), matching getDailySeries order.
const maBars = (n: number, priceAt: (i: number) => number): DailyBar[] =>
  Array.from({ length: n }, (_, i) => ({ date: `d${String(n - i).padStart(4, "0")}`, close: priceAt(i) }));

describe("movingAveragesFrom", () => {
  it("returns null without enough bars for even the 20-day", () => {
    expect(movingAveragesFrom(maBars(10, () => 100))).toBeNull();
  });
  it("computes the full SMA set and flags an orderly uptrend", () => {
    const ma = movingAveragesFrom(maBars(200, (i) => 200 - i))!; // newest = highest
    expect(ma.smas.map((s) => s.period)).toEqual([20, 50, 100, 200]);
    expect(ma.price).toBe(200);
    expect(ma.smas[0].value).toBeCloseTo(190.5, 6); // mean of 200..181
    expect(ma.classification).toBe("orderly uptrend");
  });
  it("flags overheated when price is far above the 50-day", () => {
    const ma = movingAveragesFrom(maBars(200, (i) => (i === 0 ? 260 : 200 - i)))!;
    expect(ma.classification).toBe("overheated");
  });
  it("flags a downtrend when the stack is inverted and price sits below it", () => {
    const ma = movingAveragesFrom(maBars(200, (i) => i + 1))!; // newest = lowest
    expect(ma.classification).toBe("downtrend");
  });
  it("uses only the MA windows it has data for", () => {
    const ma = movingAveragesFrom(maBars(60, (i) => 100 - i * 0.1))!;
    expect(ma.smas.map((s) => s.period)).toEqual([20, 50]);
  });
});

// Route fetch by URL fragment; anything unmatched 404s (empty).
function mockFetch(handlers: [string, () => { ok: boolean; text?: () => Promise<string>; json?: () => Promise<unknown> }][]) {
  return vi.fn(async (url: string) => {
    for (const [frag, resp] of handlers) if (String(url).includes(frag)) return resp();
    return { ok: false, status: 404, text: async () => "", json: async () => ({}) };
  });
}
const unix = (d: string) => Math.floor(new Date(d + "T00:00:00Z").getTime() / 1000);

describe("getDailySeries (keyless-first, multi-source)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("parses Stooq CSV (keyless) and prices from it — no API key needed", async () => {
    vi.stubGlobal("fetch", mockFetch([["stooq", () => ({ ok: true, text: async () => "Date,Open,High,Low,Close,Volume\n2026-07-01,1,1,1,100,1\n2026-07-08,1,1,1,110,1\n2026-07-09,1,1,1,120,1" })]]));
    const s = await getDailySeries("STQT", "2026-07-01");
    expect(s?.bars[0].close).toBe(120); // newest-first
    expect(computeRoi(s!, "2026-07-01", 10_000)?.value).toBeCloseTo(12_000, 6);
  });

  it("falls back to Yahoo when Stooq yields nothing", async () => {
    vi.stubGlobal("fetch", mockFetch([
      ["stooq", () => ({ ok: true, text: async () => "N/A" })],
      ["query1.finance.yahoo", () => ({ ok: true, json: async () => ({ chart: { result: [{ timestamp: [unix("2026-07-01"), unix("2026-07-08"), unix("2026-07-09")], indicators: { quote: [{ close: [100, 110, 132] }] } }] } }) })],
    ]));
    const s = await getDailySeries("YHOT", "2026-07-01");
    expect(s?.bars[0].close).toBe(132);
    expect(computeRoi(s!, "2026-07-01", 10_000)?.roiPct).toBeCloseTo(32, 6);
  });

  it("drops null/zero closes from Yahoo rather than fabricating them", async () => {
    vi.stubGlobal("fetch", mockFetch([
      ["stooq", () => ({ ok: true, text: async () => "N/A" })],
      ["query1.finance.yahoo", () => ({ ok: true, json: async () => ({ chart: { result: [{ timestamp: [unix("2026-07-01"), unix("2026-07-08"), unix("2026-07-09")], indicators: { quote: [{ close: [100, null, 120] }] } }] } }) })],
    ]));
    const s = await getDailySeries("YHNL", "2026-07-01");
    expect(s?.bars.map((b) => b.close)).toEqual([120, 100]); // the null bar is gone
  });

  const chart = (rows: [string, number | null][], meta: Record<string, unknown> = {}) => ({
    ok: true, json: async () => ({ chart: { result: [{ meta, timestamp: rows.map(([t]) => Math.floor(Date.parse(t) / 1000)), indicators: { quote: [{ close: rows.map(([, c]) => c) }] } }] } }),
  });

  it("asks only Yahoo for futures, FX, indices and coins, by the provider's symbol", async () => {
    const f = mockFetch([["query1.finance.yahoo", () => chart([["2026-07-08T04:00:00Z", 154], ["2026-07-09T04:00:00Z", 155]])]]);
    vi.stubGlobal("fetch", f);
    vi.stubEnv("ALPHA_VANTAGE_KEY", "k");
    const s = await getDailySeries("USD/JPY");
    expect(s?.ticker).toBe("JPY=X");
    const urls = f.mock.calls.map(([u]) => String(u));
    expect(urls.every((u) => u.includes("yahoo"))).toBe(true);
    expect(urls[0]).toContain("JPY%3DX");
    vi.unstubAllEnvs();
  });

  it("never prices text that names more than one thing", async () => {
    const f = mockFetch([]);
    vi.stubGlobal("fetch", f);
    expect(await getDailySeries("CIFR / HUT")).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("dates a bar in the exchange's own time zone", async () => {
    // Monday's London FX bar opens at 23:00 UTC on Sunday in summer.
    vi.stubGlobal("fetch", mockFetch([["query1.finance.yahoo", () => chart([["2026-07-05T23:00:00Z", 1.1], ["2026-07-06T23:00:00Z", 1.2]], { exchangeTimezoneName: "Europe/London" })]]));
    expect((await getDailySeries("EUR/USD"))?.bars.map((b) => b.date)).toEqual(["2026-07-07", "2026-07-06"]);
  });
});

describe("finishedBars", () => {
  it("drops the day still in progress, so an intraday price is never called a close", () => {
    const bars = [{ date: "2026-12-22", close: 5.4 }, { date: "2026-12-21", close: 5.3 }];
    expect(finishedBars(bars, "HG=F", new Date("2026-12-22T15:00:00Z"))).toEqual([bars[1]]);
    expect(finishedBars(bars, "HG=F", new Date("2026-12-22T23:00:00Z"))).toEqual(bars);
  });
});
