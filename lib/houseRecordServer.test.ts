import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Both readers of the record, the public page's loader and the member's API,
// against a `calls` table that answers at most 1,000 rows at a time, as PostgREST does.

const h = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
vi.mock("next/cache", () => ({ unstable_cache: <T,>(fn: T) => fn }));
vi.mock("@/lib/companyNames", () => ({ companyNamer: async () => () => null, callCompany: () => null }));
const client = {
  from: () => {
    let from = 0, to = Infinity;
    const q = {
      select: () => q, eq: () => q, order: () => q,
      limit: (n: number) => { to = n - 1; return q; },
      range: (a: number, b: number) => { from = a; to = b; return q; },
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: h.rows.slice(from, Math.min(to + 1, from + 1000)), error: null }).then(ok),
    };
    return q;
  },
};
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client }));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), requireUser: async () => ({ sb: client, user: { id: "u" } }) }));

import { GET } from "@/app/api/calibration/route";
import { loadHouseRecord } from "./houseRecordServer";

const DAY = 86_400_000, NOW = Date.parse("2028-06-01T12:00:00Z");
const day = (back: number) => new Date(NOW - back * DAY).toISOString();
/** One call a day on its own symbol, newest first, all settled a month after they were made. */
const row = (back: number, p: Record<string, unknown> = {}) => ({
  id: `c${back}`, instrument: `N${back}`, action: "buy", source: "brief", conviction: 3, target_text: null, crowded: null,
  created_at: day(back), horizon_date: day(back - 30).slice(0, 10), actual_pct: 1, bench_pct: 2, direction_hit: true, target_err_pct: null, graded_at: day(back - 30), graded_symbol: `S${back}`, ...p,
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubEnv("HOUSE_USER_ID", "house");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("the record's readers", () => {
  beforeEach(() => { h.rows = Array.from({ length: 2300 }, (_, i) => row(i + 31)); });

  it("scores and lists every call on the public record, back to the first one", async () => {
    const { summary, calls } = await loadHouseRecord();
    expect(summary).toMatchObject({ filed: 2300, settled: 2300, firstCallAt: day(2330).slice(0, 10) });
    expect(calls).toHaveLength(2300);
  });

  it("lists a call that is old enough but has no price, and withholds one that is still new", async () => {
    const none = { actual_pct: null, bench_pct: null, direction_hit: null, graded_at: null };
    h.rows = [row(29, none), row(30, none), row(31, none), row(40)];
    const { summary, calls } = await loadHouseRecord();
    expect(calls.map((c) => c.instrument)).toEqual(["N31", "N40"]);
    expect(summary).toMatchObject({ filed: 4, priced: 1 });
  });

  it("doesn't send the browser a target the page never shows", async () => {
    h.rows = [row(40, { target_text: "base $212.50" })];
    expect(JSON.stringify(await loadHouseRecord())).not.toContain("212.50");
  });

  it("returns every call on a member's own record", async () => {
    const body = await (await GET()).json();
    expect(body).toMatchObject({ total: 2300, graded: 2300, finalized: 2300 });
    expect(body.calls).toHaveLength(2300);
  });
});
