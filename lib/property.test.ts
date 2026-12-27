import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { quarterToDate, computeMarketStats, valueProperty, marketByKey, PROPERTY_MARKETS } from "./property";
import type { DailyBar } from "./market";

vi.mock("./supabase/admin", () => ({ createAdminClient: () => ({ from: () => ({ upsert: async () => ({ error: null }) }) }) }));

// Quarterly bars, newest-first (like the real fetchers emit).
const bars: DailyBar[] = [
  { date: "2026-03-31", close: 208 },
  { date: "2025-12-31", close: 200 },
  { date: "2025-09-30", close: 195 },
  { date: "2025-06-30", close: 190 },
  { date: "2025-03-31", close: 185 },
  { date: "2024-12-31", close: 180 },
];

describe("quarterToDate", () => {
  it("maps quarters to quarter-end dates", () => {
    expect(quarterToDate("2024-Q1")).toBe("2024-03-31");
    expect(quarterToDate("2024 Q4")).toBe("2024-12-31");
  });
  it("rejects junk", () => {
    expect(quarterToDate("Q1")).toBeNull();
    expect(quarterToDate("2024-Q5")).toBeNull();
  });
});

describe("computeMarketStats", () => {
  it("derives QoQ and YoY from the real series", () => {
    const s = computeMarketStats(bars)!;
    expect(s.latest.close).toBe(208);
    expect(s.qoqPct).toBeCloseTo(4, 6);          // 208/200
    expect(s.yoyPct).toBeCloseTo((208 / 185 - 1) * 100, 6); // vs 2025-03-31
    expect(s.spark[s.spark.length - 1]).toBe(208); // oldest→newest
  });
  it("returns nulls when there's no history to compare", () => {
    const s = computeMarketStats([bars[0]])!;
    expect(s.qoqPct).toBeNull();
    expect(s.yoyPct).toBeNull();
  });
});

describe("valueProperty", () => {
  it("scales the purchase price by the index move since purchase", () => {
    const v = valueProperty(bars, 500_000, "2025-01-15")!; // entry rolls back to 2024-12-31 (180)
    expect(v.entryLevel).toBe(180);
    expect(v.value).toBeCloseTo(500_000 * (208 / 180), 6);
    expect(v.deltaPct).toBeCloseTo((208 / 180 - 1) * 100, 6);
  });
  it("gives no estimate for a purchase from before the index starts", () => {
    expect(valueProperty(bars, 300_000, "2020-01-01")).toBeNull();
  });
  it("rejects nonsense inputs", () => {
    expect(valueProperty([], 500_000, "2025-01-01")).toBeNull();
    expect(valueProperty(bars, 0, "2025-01-01")).toBeNull();
  });
});

describe("getPropertySeries", () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const stored = (row: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) }) as unknown as SupabaseClient;

  it("gives every source a deadline", async () => {
    vi.stubEnv("FRED_API_KEY", "k");
    const deadline = vi.spyOn(AbortSignal, "timeout");
    const f = vi.fn<typeof fetch>(async () => new Response("", { status: 503 }));
    vi.stubGlobal("fetch", f);
    const lib = await import("./property");
    for (const m of PROPERTY_MARKETS) await lib.getPropertySeries(stored(null), m.key);
    expect(f).toHaveBeenCalledTimes(PROPERTY_MARKETS.length);
    for (const [, init] of f.mock.calls) expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(deadline).toHaveBeenCalledTimes(PROPERTY_MARKETS.length);
    deadline.mockRestore();
  });

  it("serves the bars it holds when today's fetch fails", async () => {
    vi.stubGlobal("fetch", async () => { throw new Error("down"); });
    const { getPropertySeries } = await import("./property");
    expect(await getPropertySeries(stored({ bars, fetched_at: "2026-01-01T00:00:00Z" }), "sg-hdb")).toEqual({ ticker: "sg-hdb", bars });
    expect(await getPropertySeries(stored(null), "sg-hdb")).toBeNull();
  });
});

describe("market registry", () => {
  it("covers SG and AU at country + granular level", () => {
    expect(PROPERTY_MARKETS.filter((m) => m.country === "SG")).toHaveLength(3);
    expect(PROPERTY_MARKETS.filter((m) => m.country === "AU")).toHaveLength(4);
    expect(marketByKey("sg-hdb")?.unit).toBe("index");
    expect(marketByKey("au-nsw")?.unit).toBe("price");
    expect(marketByKey("nope")).toBeNull();
  });
});
