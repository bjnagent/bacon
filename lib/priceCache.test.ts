import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DailyBar, DailySeries } from "./market";

const fetched: { ticker: string; since?: string }[] = [];
let provider: (ticker: string) => DailySeries | null | Promise<never> = () => null;
const written: Record<string, unknown>[] = [];

vi.mock("./market", async (orig) => ({
  ...(await orig<typeof import("./market")>()),
  getDailySeries: async (ticker: string, since?: string) => { fetched.push({ ticker, since }); return provider(ticker); },
}));
vi.mock("./supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ upsert: async (row: Record<string, unknown>) => { written.push(row); return { error: null }; } }) }),
}));

const { getCachedSeries, getCachedSeriesMany, isCurrent } = await import("./priceCache");

type Row = { ticker: string; bars: DailyBar[]; fetched_at: string };
const db = (rows: Row[]) => ({
  from: () => {
    let out = rows;
    const q = {
      select: () => q,
      eq: (_c: string, v: string) => { out = rows.filter((r) => r.ticker === v); return q; },
      in: (_c: string, v: string[]) => { out = rows.filter((r) => v.includes(r.ticker)); return q; },
      maybeSingle: async () => ({ data: out[0] ?? null, error: null }),
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: out, error: null }).then(res),
    };
    return q;
  },
}) as unknown as SupabaseClient;

const bars = (...dates: string[]): DailyBar[] => dates.map((date, i) => ({ date, close: 100 - i }));
const NOW = new Date("2026-12-22T14:00:00Z");   // Tuesday 9am in New York: Monday the 21st is the newest close

beforeEach(() => { vi.useFakeTimers({ now: NOW }); fetched.length = 0; written.length = 0; provider = () => null; });
afterEach(() => { vi.useRealTimers(); });

describe("isCurrent", () => {
  const held = bars("2026-12-21", "2026-12-18");
  it("is good for as long as no newer session has closed", () => {
    expect(isCurrent(held, "2026-12-21T21:30:00Z", "NVDA")).toBe(true);
    // Friday's fetch still answers on Sunday, which the old UTC-day rule refetched.
    expect(isCurrent(bars("2026-12-18"), "2026-12-18T22:00:00Z", "NVDA", undefined, new Date("2026-12-20T18:00:00Z"))).toBe(true);
  });
  it("goes stale the evening a session closes, not at the next UTC midnight", () => {
    expect(isCurrent(held, "2026-12-22T00:30:00Z", "NVDA", undefined, new Date("2026-12-22T21:30:00Z"))).toBe(false);
  });
  it("doesn't ask again within minutes when the provider is behind", () => {
    expect(isCurrent(bars("2026-12-18"), "2026-12-22T13:50:00Z", "NVDA")).toBe(true);
    expect(isCurrent(bars("2026-12-18"), "2026-12-22T13:00:00Z", "NVDA")).toBe(false);
  });
  it("refetches when the history doesn't reach the date asked for", () => {
    expect(isCurrent(held, "2026-12-21T21:30:00Z", "NVDA", "2026-06-01")).toBe(false);
  });
  it("waits hours, not minutes, when an exchange abroad published nothing: it was probably closed", () => {
    const last = bars("2026-12-30"), at = (iso: string) => new Date(iso);   // Tokyo is shut from 31 December to 3 January
    const evening = "2027-01-01T10:00:00Z";                                 // 7pm there
    expect(isCurrent(last, evening, "7203.T", undefined, at("2027-01-01T14:00:00Z"))).toBe(true);
    expect(isCurrent(last, evening, "7203.T", undefined, at("2027-01-01T17:00:00Z"))).toBe(false);
    expect(isCurrent(last, evening, "^N225", undefined, at("2027-01-01T14:00:00Z"))).toBe(true);
    // Asked within the hour of the close, the price may simply not have been out yet.
    expect(isCurrent(last, "2027-01-01T07:00:00Z", "7203.T", undefined, at("2027-01-01T07:30:00Z"))).toBe(false);
    // A close since then is always worth asking for.
    expect(isCurrent(bars("2026-12-29"), "2026-12-30T05:00:00Z", "7203.T", undefined, at("2026-12-30T07:00:00Z"))).toBe(false);
    // New York's holidays are known, so there a missing close is only late.
    expect(isCurrent(bars("2026-12-18"), "2026-12-22T01:00:00Z", "NVDA", undefined, at("2026-12-22T03:00:00Z"))).toBe(false);
  });
});

describe("getCachedSeries", () => {
  it("answers from the cache without touching a provider", async () => {
    const s = await getCachedSeries(db([{ ticker: "JPY=X", bars: bars("2026-12-21"), fetched_at: "2026-12-21T23:00:00Z" }]), "USD/JPY");
    expect(s).toEqual({ ticker: "JPY=X", bars: bars("2026-12-21") });
    expect(fetched).toEqual([]);
  });

  it("serves the bars it holds, dates and all, when a refetch fails", async () => {
    provider = () => Promise.reject(new Error("rate limited"));
    const rows = [{ ticker: "AAA", bars: bars("2026-12-17", "2026-12-16"), fetched_at: "2026-12-17T22:00:00Z" }];
    expect((await getCachedSeries(db(rows), "AAA"))?.bars[0].date).toBe("2026-12-17");
    expect(written).toEqual([]);
    // …and backs off instead of hammering a provider that is already down.
    await getCachedSeries(db(rows), "AAA");
    expect(fetched).toHaveLength(1);
  });

  it("keeps its longer history when a refetch brings nothing newer, and notes that it asked", async () => {
    provider = (ticker) => ({ ticker, bars: bars("2026-12-17") });
    const held = bars("2026-12-17", "2026-12-16", "2026-12-15");
    const s = await getCachedSeries(db([{ ticker: "BBB", bars: held, fetched_at: "2026-12-17T22:00:00Z" }]), "BBB");
    expect(s?.bars).toEqual(held);
    expect(written).toEqual([{ ticker: "BBB", bars: held, fetched_at: NOW.toISOString() }]);
  });

  it("never lets a series that stops earlier replace newer closes, however long it is", async () => {
    provider = (ticker) => ({ ticker, bars: bars("2026-11-30", "2026-11-27", "2026-11-25", "2026-11-24") });
    const s = await getCachedSeries(db([{ ticker: "FFF", bars: bars("2026-12-18", "2026-12-17"), fetched_at: "2026-12-18T22:00:00Z" }]), "FFF");
    expect(s?.bars[0].date).toBe("2026-12-18");
    expect(written).toEqual([]);
  });

  it("backs off from a name it holds nothing for, too", async () => {
    provider = () => Promise.reject(new Error("rate limited"));
    await getCachedSeries(db([]), "GGG").catch(() => null);
    expect(await getCachedSeries(db([]), "GGG")).toBeNull();
    expect(fetched).toHaveLength(1);
    vi.advanceTimersByTime(6 * 60 * 1000);
    provider = (ticker) => ({ ticker, bars: bars("2026-12-21") });
    expect((await getCachedSeries(db([]), "GGG"))?.bars).toHaveLength(1);
  });

  it("takes no for an answer for hours, but only about a name it never had a price for", async () => {
    await getCachedSeriesMany(db([]), ["ZQA", "ZQB"]);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect((await getCachedSeriesMany(db([]), ["ZQA", "ZQB"])).size).toBe(0);
    expect(fetched).toHaveLength(2);
    vi.advanceTimersByTime(3 * 60 * 60 * 1000);
    await getCachedSeriesMany(db([]), ["ZQA"]);
    expect(fetched).toHaveLength(3);

    // A provider that briefly says a real name doesn't exist costs it minutes, not the evening.
    const rows = [{ ticker: "HHH", bars: bars("2026-12-18"), fetched_at: "2026-12-18T22:00:00Z" }];
    expect((await getCachedSeries(db(rows), "HHH"))?.bars[0].date).toBe("2026-12-18");
    vi.advanceTimersByTime(6 * 60 * 1000);
    provider = (ticker) => ({ ticker, bars: bars("2026-12-21", "2026-12-18") });
    expect((await getCachedSeries(db(rows), "HHH"))?.bars[0].date).toBe("2026-12-21");
  });

  it("asks again within minutes about a share that hasn't had its first close", async () => {
    provider = (ticker) => ({ ticker, bars: [] });
    expect(await getCachedSeries(db([]), "III")).toBeNull();
    vi.advanceTimersByTime(6 * 60 * 1000);
    provider = (ticker) => ({ ticker, bars: bars("2026-12-21") });
    expect((await getCachedSeries(db([]), "III"))?.bars).toHaveLength(1);
  });

  it("drops an in-progress bar an older version stored", async () => {
    const s = await getCachedSeries(db([{ ticker: "CCC", bars: bars("2026-12-22", "2026-12-21"), fetched_at: "2026-12-22T13:55:00Z" }]), "CCC");
    expect(s?.bars.map((b) => b.date)).toEqual(["2026-12-21"]);
  });

  it("writes a refetch through under the provider symbol", async () => {
    provider = (ticker) => ({ ticker, bars: bars("2026-12-21", "2026-12-18") });
    await getCachedSeries(db([]), "Copper");
    expect(fetched[0].ticker).toBe("HG=F");
    expect(written[0]).toMatchObject({ ticker: "HG=F" });
  });

  it("does not price what names no single instrument", async () => {
    expect(await getCachedSeries(db([]), "CIFR / HUT")).toBeNull();
    expect(fetched).toEqual([]);
  });
});

describe("getCachedSeriesMany", () => {
  it("loses only the symbol that failed", async () => {
    provider = (ticker) => (ticker === "DDD" ? Promise.reject(new Error("down")) : { ticker, bars: bars("2026-12-21") });
    const out = await getCachedSeriesMany(db([]), ["DDD", "EEE", "EEE"]);
    expect([...out.keys()]).toEqual(["EEE"]);
  });
});
