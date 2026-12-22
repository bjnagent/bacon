import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DailyBar } from "./market";

// The query side runs against a small in-memory table, so what it asks for (and
// what it never lets out) can be checked.
const { db, series } = vi.hoisted(() => ({
  db: { rows: [] as Record<string, unknown>[], error: null as { message: string } | null, asked: [] as string[] },
  series: new Map<string, unknown>(),
}));
vi.mock("next/cache", () => ({ unstable_cache: <T,>(fn: T) => fn }));
vi.mock("./priceCache", () => ({ getCachedSeries: async (_db: unknown, sym: string) => (series.has(sym) ? { ticker: sym, bars: series.get(sym) } : null) }));
vi.mock("./supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let rows = db.rows;
      const q = {
        select: (cols: string) => { db.asked.push(`${table}:${cols}`); return q; },
        eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return q; },
        gte: (k: string, v: string) => { rows = rows.filter((r) => String(r[k]) >= v); return q; },
        lte: (k: string, v: string) => { rows = rows.filter((r) => String(r[k]) <= v); return q; },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: db.error }),
        then: (done: (r: unknown) => unknown) => Promise.resolve({ data: rows, error: db.error }).then(done),
      };
      return q;
    },
  }),
}));

import { getAgedBrief, measureAged, pickAged } from "./agedBrief";
import { toDailyBrief, type StoredItem } from "./briefView";

const TODAY = "2026-12-21";

describe("pickAged", () => {
  it("takes the brief nearest 30 days old", () => {
    expect(pickAged(["2026-11-18", "2026-11-20", "2026-11-23"], TODAY)).toBe("2026-11-20");
    expect(pickAged(["2026-11-21", "2026-11-20"], TODAY)).toBe("2026-11-21");
  });
  it("takes the older one on a tie, whatever order they come in", () => {
    expect(pickAged(["2026-11-22", "2026-11-20"], TODAY)).toBe("2026-11-20");
    expect(pickAged(["2026-11-20", "2026-11-22"], TODAY)).toBe("2026-11-20");
  });
  it("never goes outside 28 to 35 days", () => {
    expect(pickAged(["2026-11-23"], TODAY)).toBe("2026-11-23");
    expect(pickAged(["2026-11-16"], TODAY)).toBe("2026-11-16");
    expect(pickAged(["2026-11-24", "2026-11-15", "2026-12-20"], TODAY)).toBeNull();
    expect(pickAged([], TODAY)).toBeNull();
  });
});

const item = (over: Partial<StoredItem>): StoredItem => ({
  name: "Cameco", ticker: "CCJ", cls: "Equity / Stock", horizon: "6–12 months", action: "Buy — contracts are rising",
  thesis: "Utilities are signing longer contracts at higher prices.", signals: "Term price up",
  checks: "Confirm: the term price rises again. · Kill: a mine restart is pulled forward.", ...over,
});
const row = (items: StoredItem[], over = {}) => ({
  id: "b1", user_id: "house", brief_date: "2026-11-20", created_at: "2026-11-20T10:00:00Z",
  intro: "Uranium buyers are paying up for longer contracts. The rest was noise.", caveat: "Research only.", items, ...over,
});
/** Newest first, as they are cached. */
const bars = (...pairs: [string, number][]): DailyBar[] => pairs.map(([date, close]) => ({ date, close })).reverse();
const SPY = bars(["2026-11-19", 590], ["2026-11-20", 600], ["2026-12-18", 612]);
const measure = (items: StoredItem[], prices: Record<string, DailyBar[]>) =>
  measureAged(toDailyBrief(row(items), [], { levels: false }), (s) => ({ SPY, ...prices })[s], TODAY);

describe("measureAged", () => {
  it("measures every idea and the S&P 500 over the same days", () => {
    const b = measure([item({})], { CCJ: bars(["2026-11-20", 100], ["2026-12-18", 110], ["2026-12-21", 200]) })!;
    expect(b.asOf).toBe("2026-12-18");
    expect(b.bench).toBeCloseTo(2);
    expect(b.ideas[0].move).toBeCloseTo(10); // not the close the benchmark hasn't reached yet
    expect(b.days).toBe(31);
  });

  it("keeps the misses, and counts them", () => {
    const b = measure(
      [item({}), item({ name: "Palantir", ticker: "PLTR", action: "Avoid — crowded" }), item({ name: "Gold", ticker: "GLD", cls: "ETF / Fund" })],
      { CCJ: bars(["2026-11-20", 100], ["2026-12-18", 90]), PLTR: bars(["2026-11-20", 100], ["2026-12-18", 120]), GLD: bars(["2026-11-20", 100], ["2026-12-18", 104]) },
    )!;
    expect(b.ideas.map((i) => i.outcome)).toEqual(["wrong", "wrong", "right"]);
    expect([b.right, b.directional]).toEqual([1, 3]);
  });

  it("lists an idea with no direction or no price, without judging it", () => {
    const b = measure(
      [item({ action: "Watch — waiting on a print" }), item({ name: "Norwood Financial", ticker: "NWFL" })],
      { CCJ: bars(["2026-11-20", 100], ["2026-12-18", 90]) },
    )!;
    expect(b.ideas.map((i) => i.outcome)).toEqual(["watch", "unpriced"]);
    expect(b.ideas[1].move).toBeNull();
    expect(b.directional).toBe(0);
  });

  it("doesn't pass off an old price as today's", () => {
    const b = measure([item({})], { CCJ: bars(["2026-11-20", 100], ["2026-12-01", 140]) })!;
    expect(b.ideas[0].outcome).toBe("unpriced");
    const late = measure([item({})], { CCJ: bars(["2026-12-10", 100], ["2026-12-18", 140]) })!;
    expect(late.ideas[0].outcome).toBe("unpriced");
  });

  it("is null without the S&P 500 to stand beside it", () => {
    const brief = toDailyBrief(row([item({})]));
    expect(measureAged(brief, () => null, TODAY)).toBeNull();
    expect(measureAged(brief, () => bars(["2026-11-19", 590], ["2026-11-20", 600]), TODAY)).toBeNull();
  });
});

describe("getAgedBrief", () => {
  beforeEach(() => {
    vi.stubEnv("HOUSE_USER_ID", "house");
    db.error = null; db.asked = []; series.clear();
    series.set("SPY", SPY);
    series.set("CCJ", bars(["2026-11-20", 100], ["2026-12-18", 90]));
    db.rows = [row([item({ entry: "$95", stop: "$88", size: "2%" })]), row([item({ name: "Somebody else's" })], { user_id: "member", brief_date: "2026-11-21" })];
  });
  afterEach(() => { vi.unstubAllEnvs(); });
  const now = new Date(`${TODAY}T12:00:00Z`);

  it("reads the house account's brief and nobody else's", async () => {
    const b = await getAgedBrief(now);
    expect(b?.briefDate).toBe("2026-11-20");
    expect(b?.ideas.map((i) => i.outcome)).toEqual(["wrong"]);
    expect(db.asked[0]).toBe("daily_briefs:brief_date"); // chosen on dates alone
  });
  it("never carries an entry, stop or size", async () => {
    const out = JSON.stringify(await getAgedBrief(now));
    expect(out).toContain("Cameco");
    for (const level of ["$95", "$88", "2%"]) expect(out).not.toContain(level);
  });
  it("shows nothing when it isn't configured, has no brief of that age, or can't read one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("HOUSE_USER_ID", "");
    expect(await getAgedBrief(now)).toBeNull();
    vi.stubEnv("HOUSE_USER_ID", "house");
    expect(await getAgedBrief(new Date("2027-03-01T12:00:00Z"))).toBeNull();
    db.error = { message: "down" };
    expect(await getAgedBrief(now)).toBeNull();
  });
});
