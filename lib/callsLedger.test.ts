// Filing and grading calls against a small in-memory `calls` table that filters
// the way PostgREST does, with and without the graded_symbol column.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DailyBar, DailySeries } from "./market";

const h = vi.hoisted(() => ({ series: {} as Record<string, unknown>, asked: [] as string[] }));
vi.mock("./priceCache", () => ({ getCachedSeries: async (_: unknown, s: string) => { h.asked.push(s); return h.series[s] ?? null; } }));
vi.mock("./property", async (orig) => ({ marketByKey: (await orig<typeof import("./property")>()).marketByKey, getPropertySeries: async (_: unknown, s: string) => h.series[`property:${s}`] ?? null }));

import { callsFromBrief, callsToFile, callWindow, gradeCalls, gradedSymbolFor, recordCalls, type NewCall, type RecentCall } from "./calls";

type Row = Record<string, unknown>;
const NOW = new Date("2026-12-22T22:00:00Z"), TODAY = "2026-12-22";

class Table implements PromiseLike<{ data: unknown; error: unknown }> {
  private tests: ((r: Row) => boolean)[] = [];
  private patch: Row | null = null;
  private put: Row[] | null = null;
  private cols = "";
  private max = 1000;   // PostgREST never returns more in one answer
  private skip = 0;
  private sort?: (a: Row, b: Row) => number;
  constructor(private db: Db, private name: string) {}
  private get rows() { return (this.db.tables[this.name] ??= []); }
  select(c = "") { this.cols = c; return this; }
  update(p: Row) { this.patch = p; return this; }
  upsert(rows: Row[]) { this.put = rows; return this; }
  eq(c: string, v: unknown) { this.tests.push((r) => r[c] === v); return this; }
  neq(c: string, v: unknown) { this.tests.push((r) => r[c] != null && r[c] !== v); return this; }
  is(c: string) { this.tests.push((r) => r[c] == null); return this; }
  not(c: string, op: string, v: unknown) { this.tests.push(op === "in" ? (r) => !String(v).slice(1, -1).split(",").includes(String(r[c])) : (r) => r[c] != null); return this; }
  in(c: string, vs: unknown[]) { this.tests.push((r) => vs.includes(r[c])); return this; }
  lte(c: string, v: string) { this.tests.push((r) => String(r[c]) <= v); return this; }
  gt(c: string, v: string) { this.tests.push((r) => String(r[c]) > v); return this; }
  gte(c: string, v: string) { this.tests.push((r) => String(r[c]) >= v); return this; }
  or(f: string) { this.cols += f; if (f.startsWith("graded_symbol.is.null")) this.tests.push((r) => r.graded_symbol !== "void"); return this; }
  order(c: string, o = { ascending: true }) { this.sort ??= (a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (o.ascending ? 1 : -1); return this; }
  range(a: number, b: number) { this.skip = a; return this.limit(b - a + 1); }
  limit(n: number) { this.max = Math.min(n, 1000); return this; }
  then<A, B>(ok?: ((v: { data: unknown; error: unknown }) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) { return Promise.resolve(this.run()).then(ok, bad); }
  private run() {
    const names = `${this.cols} ${JSON.stringify(this.patch ?? this.put ?? "")}`;
    if (this.name === "calls" && !this.db.hasColumn && names.includes("graded_symbol")) return { data: null, error: { code: this.put || this.patch ? "PGRST204" : "42703", message: "column calls.graded_symbol does not exist" } };
    if (this.put) {
      for (const p of this.put) {
        const cur = this.rows.find((r) => ["user_id", "source", "instrument", "call_date"].every((k) => r[k] === p[k]));
        if (cur) Object.assign(cur, p); else this.rows.push({ ...p });
      }
      return { data: null, error: null };
    }
    const hit = this.rows.filter((r) => this.tests.every((t) => t(r)));
    if (this.patch) { for (const r of hit) Object.assign(r, this.patch); return { data: null, error: null }; }
    return { data: (this.sort ? [...hit].sort(this.sort) : hit).slice(this.skip, this.skip + this.max).map((r) => ({ ...r })), error: null };
  }
}
class Db {
  tables: Record<string, Row[]> = {};
  hasColumn = true;
  from(name: string) { return new Table(this, name); }
  get client() { return this as unknown as SupabaseClient; }
}

/** Daily closes from `from` to `to`, moving in a straight line between two prices. */
function line(ticker: string, a: number, b: number, from = "2026-06-01", to = "2026-12-21"): DailySeries {
  const start = Date.parse(from), n = (Date.parse(to) - start) / 86_400_000, bars: DailyBar[] = [];
  for (let i = 0; i <= n; i++) bars.push({ date: new Date(start + i * 86_400_000).toISOString().slice(0, 10), close: a + ((b - a) * i) / n });
  return { ticker, bars: bars.reverse() };
}

let db: Db;
beforeEach(() => {
  db = new Db();
  h.asked = [];
  h.series = { SPY: line("SPY", 600, 660) };
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

let id = 0;
const stored = (p: Row): Row => ({
  id: `c${id++}`, user_id: "u", source: "brief", instrument: "FRO", action: "buy", target_text: null, target_base: null, target_kind: null,
  horizon_date: "2026-12-01", created_at: "2026-09-01T13:00:00Z", actual_pct: null, bench_pct: null, direction_hit: null, target_err_pct: null, graded_at: null, graded_symbol: null, ...p,
});
const add = (p: Row) => { const r = stored(p); (db.tables.calls ??= []).push(r); return r; };

describe("gradedSymbolFor", () => {
  it.each([
    [{ instrument: "USD/JPY" }, "JPY=X"], [{ instrument: "HG=F" }, "HG=F"], [{ instrument: "BTC" }, "BTC-USD"],
    [{ instrument: "HG", cls: "Commodity" }, "HG=F"], [{ instrument: "HG", cls: "Equity / Stock" }, "HG"],
    [{ instrument: "CIFR / HUT" }, "void"], [{ instrument: "^TNX" }, "void"],
  ] as const)("%o → %s", (c, want) => expect(gradedSymbolFor({ source: "brief", ...c })).toBe(want));
  it("keeps a property market's own key", () => expect(gradedSymbolFor({ source: "property", instrument: "sg-hdb" })).toBe("sg-hdb"));
  it("has nothing to price for a property market nobody publishes", () => expect(gradedSymbolFor({ source: "property", instrument: "nowhere" })).toBe("void"));
});

describe("callsToFile", () => {
  const call = (p: Partial<NewCall> = {}): NewCall => ({ source: "brief", instrument: "USD/JPY", action: "Buy — rates", horizonDays: 90, ...p });
  const past = (p: Partial<RecentCall> = {}): RecentCall => ({ source: "brief", instrument: "USD/JPY", action: "buy", call_date: "2026-12-18", horizon_date: "2026-12-20", graded_symbol: "JPY=X", ...p });
  const filed = (calls: NewCall[], recent: RecentCall[]) => callsToFile(calls, recent, TODAY).map((c) => c.instrument);

  it("files an idea once per run, however it is spelled", () => {
    expect(filed([call()], [])).toEqual(["USD/JPY"]);
    expect(filed([call({ instrument: "USDJPY" })], [past()])).toEqual([]);
    expect(filed([call()], [past({ instrument: "USDJPY", graded_symbol: null })])).toEqual([]);   // filed before the column
  });
  it("files a change of direction", () => expect(filed([call({ action: "Avoid — rates" })], [past()])).toEqual(["USD/JPY"]));
  it("files again once the last one is over a fortnight old", () => {
    expect(filed([call()], [past({ call_date: "2026-12-08" })])).toEqual([]);
    expect(filed([call()], [past({ call_date: "2026-12-07" })])).toEqual(["USD/JPY"]);
  });
  it("doesn't file it again while the last one is still open", () => {
    expect(filed([call()], [past({ call_date: "2026-10-01", horizon_date: "2026-12-23" })])).toEqual([]);
    expect(filed([call()], [past({ call_date: "2026-10-01", horizon_date: TODAY })])).toEqual(["USD/JPY"]);
    expect(filed([call({ action: "Avoid — rates" })], [past({ call_date: "2026-10-01", horizon_date: "2027-01-23" })])).toEqual(["USD/JPY"]);
  });
  it("files an idea held for ninety days once per horizon, not once a fortnight", () => {
    const days = (horizonDays: number) => {
      const recent: RecentCall[] = [], at = (i: number) => new Date(Date.parse("2026-09-01") + i * 86_400_000).toISOString().slice(0, 10);
      for (let i = 0; i < 90; i++) if (callsToFile([call({ horizonDays })], recent.filter((r) => r.horizon_date > at(i)), at(i)).length) recent.push(past({ call_date: at(i), horizon_date: at(i + horizonDays) }));
      return recent.length;
    };
    expect(days(180)).toBe(1);
    expect(days(56)).toBe(2);
  });
  it("still updates a call filed earlier today", () => {
    expect(filed([call()], [past({ call_date: "2026-12-15" }), past({ call_date: TODAY, action: "watch" })])).toEqual(["USD/JPY"]);
  });
  it("files one row when a brief names the same thing twice", () => expect(filed([call(), call({ instrument: "USDJPY" })], [])).toEqual(["USD/JPY"]));
  it("files nothing that isn't a call", () => expect(filed([call({ action: "Verdict — see below" }), call({ action: "**Buy** — rates" })], [])).toEqual(["USD/JPY"]));
  it("files a basket as void, and only once", () => {
    expect(callsToFile([call({ instrument: "CIFR / HUT" })], [], TODAY)[0].symbol).toBe("void");
    expect(filed([call({ instrument: "CIFR / HUT" })], [past({ instrument: "CIFR / HUT", graded_symbol: "void" })])).toEqual([]);
  });
});

describe("recordCalls", () => {
  const [copper] = callsFromBrief([{ name: "Copper", ticker: "HG", cls: "Commodity", action: "Accumulate — supply", target: "est. +12%", horizon: "4-8 weeks" }], { HG: "hot" });

  it("stores what the call will be priced on, while its class is still known", async () => {
    await recordCalls(db.client, "u", [copper]);
    expect(db.tables.calls).toMatchObject([{ instrument: "HG", graded_symbol: "HG=F", action: "accumulate", target_base: 12, target_kind: "pct", call_date: TODAY }]);
  });
  it("stores the call as one plain word", async () => {
    await recordCalls(db.client, "u", [{ ...copper, action: "**Accumulate**: supply" }]);
    expect(db.tables.calls[0].action).toBe("accumulate");
  });
  it("does not file it again the next day", async () => {
    db.tables.calls = [{ user_id: "u", source: "brief", instrument: "HG=F", action: "buy", graded_symbol: "HG=F", call_date: "2026-12-21", horizon_date: "2027-02-15" }];
    await recordCalls(db.client, "u", [copper]);
    expect(db.tables.calls).toHaveLength(1);
  });
  it("does not file it again months later while it is open, however much was filed since", async () => {
    const open = { user_id: "u", source: "brief", action: "buy", horizon_date: "2027-02-15" };
    db.tables.calls = [
      ...Array.from({ length: 1200 }, (_, i) => ({ ...open, instrument: `N${i}`, graded_symbol: `N${i}`, call_date: "2026-12-01" })),
      { ...open, instrument: "HG=F", graded_symbol: "HG=F", call_date: "2026-08-20" },
    ];
    await recordCalls(db.client, "u", [copper]);
    expect(db.tables.calls).toHaveLength(1201);
  });
  it("files a call taken back and made again, though the change of mind has ended since", async () => {
    const past = { user_id: "u", source: "brief", instrument: "HG=F", graded_symbol: "HG=F" };
    db.tables.calls = [
      { ...past, action: "buy", call_date: "2026-09-01", horizon_date: "2027-02-28" },
      { ...past, action: "avoid", call_date: "2026-10-01", horizon_date: "2026-11-01" },
    ];
    await recordCalls(db.client, "u", [copper]);
    expect(db.tables.calls).toHaveLength(3);
  });
  it("says so when an action isn't one it knows, instead of dropping it silently", async () => {
    await recordCalls(db.client, "u", [copper, { ...copper, instrument: "GC=F", action: "Nibble — momentum" }]);
    expect(db.tables.calls).toHaveLength(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("GC=F: Nibble"));
  });
  it("ignores another account's calls", async () => {
    db.tables.calls = [{ user_id: "other", source: "brief", instrument: "HG=F", action: "buy", graded_symbol: "HG=F", call_date: "2026-12-21", horizon_date: "2027-02-15" }];
    await recordCalls(db.client, "u", [copper]);
    expect(db.tables.calls).toHaveLength(2);
  });
  it("works, repeats included, before the column exists", async () => {
    db.hasColumn = false;
    await recordCalls(db.client, "u", [{ ...copper, instrument: "Copper" }]);
    expect(db.tables.calls).toHaveLength(1);
    expect(db.tables.calls[0]).not.toHaveProperty("graded_symbol");
    db.tables.calls[0].call_date = "2026-12-20";
    await recordCalls(db.client, "u", [{ ...copper, instrument: "HG=F" }]);
    expect(db.tables.calls).toHaveLength(1);
  });
});

describe("callWindow", () => {
  const s = line("FRO", 20, 30);
  it("runs to the latest close while the call is open", () => {
    expect(callWindow(s, "2026-11-02", "2027-02-01", TODAY)).toMatchObject({ entry: { date: "2026-11-02" }, exit: { date: "2026-12-21" }, final: false });
  });
  it("ends on the end date, not on the day it is graded", () => {
    expect(callWindow(s, "2026-07-01", "2026-09-30", TODAY)).toMatchObject({ exit: { date: "2026-09-30" }, final: true });
  });
  it("waits for a price from the end date before calling it final", () => {
    const lagging = line("FRO", 20, 30, "2026-06-01", "2026-12-18");
    expect(callWindow(lagging, "2026-09-01", "2026-12-21", TODAY)?.final).toBe(false);
    expect(callWindow(lagging, "2026-09-01", "2026-12-21", "2027-01-05")?.final).toBe(true);
  });
  it("is null without history back to the call, or anything after it", () => {
    expect(callWindow(s, "2026-05-01", "2026-09-30", TODAY)).toBeNull();
    expect(callWindow(s, "2026-12-21", "2027-02-01", TODAY)).toBeNull();
  });
});

describe("gradeCalls", () => {
  it("grades a finished call and SPY between the same two days", async () => {
    h.series.FRO = line("FRO", 20, 30);
    const r = add({ target_text: "est. +10%" });
    expect(await gradeCalls(db.client, NOW)).toEqual({ graded: 1, finalized: 1, healed: 0, voided: 0 });
    const w = callWindow(h.series.FRO as DailySeries, "2026-09-01", "2026-12-01", TODAY)!, spy = callWindow(h.series.SPY as DailySeries, "2026-09-01", "2026-12-01", TODAY)!;
    const actual = (w.exit.close / w.entry.close - 1) * 100;
    expect(r).toMatchObject({ graded_symbol: "FRO", direction_hit: true, graded_at: NOW.toISOString() });
    expect(r.actual_pct).toBeCloseTo(actual, 9);
    expect(r.bench_pct).toBeCloseTo((spy.exit.close / spy.entry.close - 1) * 100, 9);
    expect(r.target_err_pct).toBeCloseTo(actual - 10, 9);
  });

  // The production bug: "USD/JPY" was priced on USD, a leveraged chip fund, at −49%.
  it("re-prices an old finished call on what it named, once, over its own dates", async () => {
    h.series["JPY=X"] = line("JPY=X", 150, 160);
    h.series.USD = line("USD", 100, 40);
    const r = add({ instrument: "USD/JPY", actual_pct: -49, bench_pct: 3, direction_hit: false, graded_at: "2026-12-02T22:00:00Z" });
    expect(await gradeCalls(db.client, NOW)).toMatchObject({ healed: 1, graded: 0 });
    const s = h.series["JPY=X"] as DailySeries, at = (d: string) => s.bars.find((b) => b.date === d)!.close;
    expect(r.actual_pct).toBeCloseTo((at("2026-12-01") / at("2026-09-01") - 1) * 100, 9);
    expect(r).toMatchObject({ graded_symbol: "JPY=X", direction_hit: true });
    expect(h.asked).not.toContain("USD");
    expect(await gradeCalls(db.client, NOW)).toMatchObject({ healed: 0 });
  });

  it("voids a basket: no result, and never tried again", async () => {
    const r = add({ instrument: "PAAI, DCX, MKDW", actual_pct: 22, bench_pct: 3, direction_hit: true, graded_at: "2026-12-02T22:00:00Z" });
    expect(await gradeCalls(db.client, NOW)).toMatchObject({ voided: 1 });
    expect(r).toMatchObject({ graded_symbol: "void", actual_pct: null, bench_pct: null, direction_hit: null, graded_at: null });
    expect(await gradeCalls(db.client, NOW)).toEqual({ graded: 0, finalized: 0, healed: 0, voided: 0 });
  });

  it("asks the day's brief what bare letters meant, and voids them when nothing says", async () => {
    h.series["HG=F"] = line("HG=F", 4, 5);
    h.series.HG = line("HG", 20, 10);
    db.tables.daily_briefs = [{ user_id: "u", brief_date: "2026-09-01", items: [{ name: "Copper", ticker: "HG", cls: "Commodity" }] }];
    const known = add({ instrument: "HG" }), unknown = add({ instrument: "HG", created_at: "2026-09-08T13:00:00Z" });
    await gradeCalls(db.client, NOW);
    expect(known).toMatchObject({ graded_symbol: "HG=F", direction_hit: true });
    expect(unknown).toMatchObject({ graded_symbol: "void", actual_pct: null });
  });

  it("asks about letters written with a remark too: crude is not Colgate", async () => {
    h.series["CL=F"] = line("CL=F", 95, 80);
    h.series.CL = line("CL", 90, 100);
    db.tables.daily_briefs = [{ user_id: "u", brief_date: "2026-09-01", items: [{ name: "Oil (crude futures)", ticker: "CL (Dec contract)", cls: "Commodity" }] }];
    const old = { actual_pct: 7.4, direction_hit: true, graded_at: "2026-12-01T22:00:00Z", created_at: "2026-09-08T13:00:00Z" };
    const known = add({ ...old, instrument: "CL (Dec contract)", created_at: "2026-09-01T13:00:00Z" });
    const unknown = add({ ...old, instrument: "CL (front contract)" }), plain = add({ ...old, instrument: "CL (crude oil futures)" });
    await gradeCalls(db.client);
    expect(known).toMatchObject({ graded_symbol: "CL=F", direction_hit: false });
    expect(unknown).toMatchObject({ graded_symbol: "void", actual_pct: null, graded_at: null });
    expect(plain).toMatchObject({ graded_symbol: "CL=F", direction_hit: false });
  });
  it("corrects an open call already marked as the wrong meaning, and leaves the rest as marked", async () => {
    h.series["HG=F"] = line("HG=F", 4, 5);
    h.series.HG = line("HG", 20, 10);
    db.tables.daily_briefs = [{ user_id: "u", brief_date: "2026-09-01", items: [{ name: "Copper", ticker: "HG (futures)", cls: "Commodity" }, { name: "Hamilton Insurance", ticker: "HG", cls: "Equity" }] }];
    const marked = { graded_symbol: "HG", actual_pct: -20, horizon_date: "2027-02-01" };
    const copper = add({ ...marked, instrument: "HG (futures)" }), insurer = add({ ...marked, instrument: "HG" });
    const unsaid = add({ ...marked, instrument: "HG", created_at: "2026-09-08T13:00:00Z" });
    await gradeCalls(db.client);
    expect(copper).toMatchObject({ graded_symbol: "HG=F", direction_hit: true });
    for (const r of [insurer, unsaid]) expect(r).toMatchObject({ graded_symbol: "HG", direction_hit: false });
  });
  it("keeps an old grade it can't redo if it was on the right symbol, and withdraws it if it wasn't", async () => {
    const right = add({ instrument: "GONE", actual_pct: 5, direction_hit: true, graded_at: "2026-12-02T22:00:00Z" });
    const wrong = add({ instrument: "EUR/USD", actual_pct: 70, direction_hit: true, graded_at: "2026-12-02T22:00:00Z" });
    await gradeCalls(db.client, NOW);
    expect(right).toMatchObject({ graded_symbol: "GONE", actual_pct: 5, graded_at: "2026-12-02T22:00:00Z" });
    expect(wrong).toMatchObject({ graded_symbol: "EURUSD=X", actual_pct: null, direction_hit: null, graded_at: null });
  });

  it("gives up on a listing two months after its end date, but not on a night when no prices came through", async () => {
    const r = add({ instrument: "GONE", horizon_date: "2026-10-01" }), yen = add({ instrument: "USD/JPY", horizon_date: "2026-10-01" });
    const spy = h.series.SPY;
    h.series.SPY = null;
    await gradeCalls(db.client, NOW);
    expect(r.graded_symbol).toBeNull();
    h.series.SPY = spy;
    await gradeCalls(db.client, NOW);
    expect(r.graded_symbol).toBe("void");
    expect(yen.graded_symbol).toBeNull();
  });

  it("prices a long call at 30 days however many shorter ones are waiting", async () => {
    h.series.FRO = line("FRO", 20, 30);
    for (let i = 0; i < 700; i++) add({ horizon_date: "2027-01-20", created_at: "2026-10-22T13:00:00Z", actual_pct: 1 });
    const long = add({ horizon_date: "2027-05-20", created_at: "2026-11-21T13:00:00Z" }), over = add({ horizon_date: "2026-12-20", created_at: "2026-09-21T13:00:00Z" });
    await gradeCalls(db.client, NOW);
    expect(long.actual_pct).toBeGreaterThan(0);
    expect(long.graded_at).toBeNull();
    expect(over.graded_at).not.toBeNull();
  });

  it("scores a target on what was written, not on the number stored for it", async () => {
    h.series.FRO = line("FRO", 20, 30);
    const r = add({ target_text: "est. +10-15%", target_base: -15, target_kind: "pct" });
    await gradeCalls(db.client, NOW);
    expect(r.target_err_pct).toBeCloseTo(Number(r.actual_pct) - 12.5, 9);
  });

  it("doesn't score a target quoted in another unit", async () => {
    h.series["HG=F"] = line("HG=F", 4, 5);
    const r = add({ instrument: "HG=F", target_text: "$13,500 a tonne" });
    await gradeCalls(db.client, NOW);
    expect(r.graded_at).not.toBeNull();
    expect(r.target_err_pct).toBeNull();
  });

  it("grades property on its own index, with no benchmark", async () => {
    h.series["property:sg-hdb"] = line("sg-hdb", 100, 103);
    const r = add({ instrument: "sg-hdb", source: "property" });
    await gradeCalls(db.client, NOW);
    expect(r).toMatchObject({ bench_pct: null, direction_hit: true, graded_symbol: "sg-hdb" });
  });

  it.each([
    ["an end date that isn't one", { horizon_date: "-infinity" }],
    ["a year JavaScript can't read", { horizon_date: "10000-01-01", actual_pct: 1 }],
    ["an end before its start", { horizon_date: "1990-01-01" }],
    ["an end no call has", { horizon_date: "9999-12-31" }],
    ["a start that isn't one", { created_at: "-infinity" }],
  ])("voids a row with %s, and grades the rest of its symbol", async (_, bad) => {
    h.series.FRO = line("FRO", 20, 30);
    const broken = add({ user_id: "other", ...bad }), good = add({});
    await gradeCalls(db.client, NOW);
    expect(good.graded_at).not.toBeNull();
    expect(broken).toMatchObject({ graded_symbol: "void", actual_pct: null, graded_at: null });
    expect(await gradeCalls(db.client, NOW)).toEqual({ graded: 0, finalized: 0, healed: 0, voided: 0 });
  });
  it("grades the rest of a symbol when saving one row fails", async () => {
    h.series.FRO = line("FRO", 20, 30);
    const broken = add({}), good = add({});
    const from = db.from.bind(db);
    vi.spyOn(db, "from").mockImplementation((name) => {
      const t = from(name), eq = t.eq.bind(t);
      t.eq = (c, v) => { if (v === broken.id) throw new Error("no"); return eq(c, v); };
      return t;
    });
    await gradeCalls(db.client, NOW);
    expect(good.graded_at).not.toBeNull();
  });
  it("voids what can never be priced, once it is long over: no history back to the call", async () => {
    h.series["JPY=X"] = line("JPY=X", 150, 160);
    const old = add({ instrument: "USD/JPY", created_at: "2026-01-05T13:00:00Z", horizon_date: "2026-03-01" });
    await gradeCalls(db.client, NOW);
    expect(old.graded_symbol).toBe("void");
  });

  describe("one member with a long backlog", () => {
    const HOUSE = "11111111-1111-4111-8111-111111111111";
    afterEach(() => { vi.unstubAllEnvs(); });
    /** 600 calls nobody has a price for, all ahead of everyone else's in the queue. */
    const backlog = (p: Row) => { for (let i = 0; i < 600; i++) add({ user_id: "busy", instrument: `ZZ${i}`, created_at: "2026-08-01T13:00:00Z", horizon_date: "2026-11-01", ...p }); };

    it("doesn't keep others from their result", async () => {
      h.series.FRO = line("FRO", 20, 30);
      backlog({});
      const mine = add({ user_id: "quiet" });
      await gradeCalls(db.client, NOW);
      expect(mine.graded_at).not.toBeNull();
    });
    it("doesn't keep others from their first price", async () => {
      h.series.FRO = line("FRO", 20, 30);
      backlog({ created_at: "2026-11-20T13:00:00Z", horizon_date: "2027-06-01" });
      const mine = add({ user_id: "quiet", created_at: "2026-09-01T13:00:00Z", horizon_date: "2027-02-01" });
      await gradeCalls(db.client, NOW);
      expect(mine.actual_pct).not.toBeNull();
    });
    it("still fills the room others leave", async () => {
      h.series.FRO = line("FRO", 20, 30);
      for (let i = 0; i < 300; i++) add({ user_id: "busy" });
      expect(await gradeCalls(db.client, NOW)).toMatchObject({ finalized: 300 });
    });
    it("grades the house account before anyone else", async () => {
      vi.stubEnv("HOUSE_USER_ID", HOUSE);
      for (const s of ["FRO", "NVDA"]) h.series[s] = line(s, 20, 30);
      add({ user_id: "busy", horizon_date: "2026-11-01" });
      const house = add({ user_id: HOUSE, instrument: "NVDA" });
      expect(await gradeCalls(db.client, NOW)).toMatchObject({ finalized: 2 });
      expect(house.graded_at).not.toBeNull();
      expect(h.asked.filter((x) => x !== "SPY")).toEqual(["NVDA", "FRO"]);
    });
  });

  it("still grades, on the right symbol, before the column exists; it just can't mark or repair", async () => {
    db.hasColumn = false;
    h.series["JPY=X"] = line("JPY=X", 150, 160);
    const r = add({ instrument: "USD/JPY" }), old = add({ instrument: "EUR/USD", actual_pct: 70, graded_at: "2026-12-02T22:00:00Z" }), basket = add({ instrument: "CIFR / HUT" });
    expect(await gradeCalls(db.client, NOW)).toEqual({ graded: 1, finalized: 1, healed: 0, voided: 0 });
    expect(r.direction_hit).toBe(true);
    expect(old.actual_pct).toBe(70);
    expect(basket.actual_pct).toBeNull();
  });
});
