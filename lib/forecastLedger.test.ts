// Filing and grading price bands against a small in-memory `forecasts` table.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Forecast } from "./forecast";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], series: {} as Record<string, unknown> }));
vi.mock("./priceCache", () => ({ getCachedSeries: async (_: unknown, s: string) => h.series[s] ?? null }));
vi.mock("./supabase/admin", () => ({ createAdminClient: () => client }));

const client = {
  from: () => {
    const tests: ((r: Row) => boolean)[] = [];
    let patch: Row | null = null, max = Infinity;
    const q = {
      select: () => q, order: () => q,
      update: (p: Row) => { patch = p; return q; },
      upsert: async (rows: Row[]) => { h.rows.push(...rows); return { error: null }; },
      eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return q; },
      is: (c: string) => { tests.push((r) => r[c] == null); return q; },
      in: (c: string, vs: unknown[]) => { tests.push((r) => vs.includes(r[c])); return q; },
      lte: (c: string, v: string) => { tests.push((r) => String(r[c]) <= v); return q; },
      limit: (n: number) => { max = n; return q; },
      then: (ok: (v: unknown) => unknown) => {
        const hit = h.rows.filter((r) => tests.every((t) => t(r))).slice(0, max);
        if (patch) for (const r of hit) Object.assign(r, patch);
        return Promise.resolve({ data: patch ? null : hit, error: null }).then(ok);
      },
    };
    return q;
  },
} as unknown as SupabaseClient;

import { gradeForecasts, recordForecasts } from "./forecastRecord";

const on = (day: string) => vi.setSystemTime(new Date(`${day}T13:00:00Z`));
beforeEach(() => { h.rows = []; h.series = {}; vi.useFakeTimers({ toFake: ["Date"] }); on("2026-12-22"); });
afterEach(() => { vi.useRealTimers(); });

describe("recordForecasts", () => {
  const f = (p: Partial<Forecast> = {}): Forecast => ({ symbol: "NVDA", horizonDays: 21, base: 100, baseDate: "2026-12-18", expected: 105, lo: 90, hi: 120, driftAnnualPct: 12, volAnnualPct: 40, method: "drift", ...p });
  it("files one forecast per closing price, not one per day it is still the newest", async () => {
    for (const day of ["2026-12-19", "2026-12-20", "2026-12-21"]) { on(day); await recordForecasts([f()]); }
    expect(h.rows).toHaveLength(1);
    await recordForecasts([f({ horizonDays: 63 }), f({ baseDate: "2026-12-21" }), f()]);
    expect(h.rows).toHaveLength(3);
  });
});

describe("gradeForecasts", () => {
  const due = (p: Row): Row => { const r = { id: `f${h.rows.length}`, symbol: "NVDA", horizon_days: 21, base: 100, expected: 105, lo: 90, hi: 120, base_date: "2026-10-01", due_date: "2026-10-31", graded_at: null, ...p }; h.rows.push(r); return r; };
  it("closes one that still has no price a month after it was due, and waits until then", async () => {
    h.series.SPY = { ticker: "SPY", bars: [{ date: "2026-12-21", close: 600 }] };
    h.series.OLD = { ticker: "OLD", bars: [{ date: "2026-10-05", close: 100 }, { date: "2026-10-01", close: 100 }] };
    const lost = [due({ symbol: "GONE" }), due({ symbol: "CIFR / HUT" }), due({ symbol: "OLD" })];
    const late = due({ symbol: "GONE", due_date: "2026-12-10" });
    expect(await gradeForecasts(client)).toEqual({ graded: 0 });
    for (const r of lost) { expect(r.graded_at).not.toBeNull(); expect(r.abs_error_pct).toBeUndefined(); }
    expect(late.graded_at).toBeNull();
  });
  it("closes nothing on a night when no prices came through", async () => {
    h.series.SPY = { ticker: "SPY", bars: [{ date: "2026-12-10", close: 600 }] };
    const r = due({ symbol: "GONE" });
    await gradeForecasts(client);
    h.series = {};
    await gradeForecasts(client);
    expect(r.graded_at).toBeNull();
  });
  it("grades one that has a price, however late", async () => {
    h.series.NVDA = { ticker: "NVDA", bars: [{ date: "2026-12-21", close: 130 }, { date: "2026-10-30", close: 110 }, { date: "2026-10-01", close: 100 }] };
    const r = due({});
    expect(await gradeForecasts(client)).toEqual({ graded: 1 });
    expect(r).toMatchObject({ actual: 110, in_band: true });
  });
});
