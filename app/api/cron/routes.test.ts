// Route-level tests for the nightly jobs' entitlement wiring: who gets swept /
// watched, the house account, the footprint gate, the compare-and-set claim,
// and that delivery (email, push) is gated on the plan and on the brief
// actually being saved. Every AI / market / email / push edge is stubbed.

import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { activeKills, type BriefRow } from "@/components/record/briefModel";
import { FakeDb, type Row } from "@/lib/billing.testing";
import { emptyBrief } from "@/lib/briefView";
import type { PriceMap } from "@/lib/email";
import type { DailyBrief, Idea } from "@/lib/marketTypes";
import type { OpportunityBrief, OpportunityItem } from "@/lib/parsers";

const h = vi.hoisted(() => ({ admin: null as unknown }));
const m = vi.hoisted(() => ({
  askCheap: vi.fn(),
  generateBrief: vi.fn(),
  notifyUser: vi.fn(),
  sendBriefEmail: vi.fn(),
  sendKillAlertEmail: vi.fn(),
  recordCalls: vi.fn(),
  gradeCalls: vi.fn(),
  gradeForecasts: vi.fn(),
  getCachedSeriesMany: vi.fn(),
  readMarketWide: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.admin }));
vi.mock("@/lib/ai", () => ({ askCheap: m.askCheap }));
vi.mock("@/lib/brief", async (orig) => ({ ...(await orig<typeof import("@/lib/brief")>()), generateBrief: m.generateBrief }));
vi.mock("@/lib/push", () => ({ notifyUser: m.notifyUser }));
vi.mock("@/lib/email", () => ({ emailEnabled: () => true, sendBriefEmail: m.sendBriefEmail, sendKillAlertEmail: m.sendKillAlertEmail }));
vi.mock("@/lib/calls", async (orig) => ({ ...(await orig<typeof import("@/lib/calls")>()), recordCalls: m.recordCalls, gradeCalls: m.gradeCalls }));
vi.mock("@/lib/forecastRecord", () => ({ getForecastMemo: async () => "", recordForecasts: async () => {}, gradeForecasts: m.gradeForecasts }));
vi.mock("@/lib/forecast", async (orig) => ({ ...(await orig<typeof import("@/lib/forecast")>()), getForecasts: async () => [] }));
vi.mock("@/lib/priceCache", () => ({ getCachedSeries: async () => null, getCachedSeriesMany: m.getCachedSeriesMany }));
vi.mock("@/lib/snapshot", () => ({
  readMarketWide: m.readMarketWide,
  fetchMarketWide: async () => ({}),
  cacheMarketWide: async () => {},
}));

import { GET as sweep } from "./sweep/route";
import { GET as watch } from "./watch/route";
import { GET as warm } from "./warm-prices/route";
import { pricesForEmail } from "./_lib/briefEmail";

const PRO = "11111111-1111-4111-8111-111111111111";
const FREE = "22222222-2222-4222-8222-222222222222";
const TRIAL = "33333333-3333-4333-8333-333333333333";
const HOUSE = "44444444-4444-4444-8444-444444444444";
const RACED = "55555555-5555-4555-8555-555555555555";
const NOTDUE = "66666666-6666-4666-8666-666666666666";
const ALL = [PRO, FREE, TRIAL, HOUSE, RACED, NOTDUE];

const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();

const item = (name: string, ticker: string): OpportunityItem => ({
  name, ticker, cls: "Equity / Stock", horizon: "3–6 months", thesis: "t", signals: "s", action: "Buy", target: "est. +10%",
  confirm: "c", kill: "k", entry: "", stop: "", size: "",
});
const BRIEF: OpportunityBrief = { intro: "Intro.", items: [item("Cameco", "CCJ"), item("Copper", "HG")], caveat: "Research, not advice." };

// Who each account is, as the cron_accounts RPC would report it.
const ACCOUNTS: Record<string, { email: string; created_at: string; sub: Row | null }> = {
  [PRO]: { email: "pro@x.test", created_at: ago(90 * DAY), sub: { plan: "pro", status: "active", provider: "stripe", current_period_end: ahead(10 * DAY) } },
  [FREE]: { email: "free@x.test", created_at: ago(90 * DAY), sub: null },
  [TRIAL]: { email: "trial@x.test", created_at: ago(2 * DAY), sub: null },
  [HOUSE]: { email: "house@x.test", created_at: ago(400 * DAY), sub: null },
  [RACED]: { email: "raced@x.test", created_at: ago(90 * DAY), sub: { plan: "desk", status: "active", provider: "app_store", current_period_end: ahead(10 * DAY) } },
  [NOTDUE]: { email: "nd@x.test", created_at: ago(90 * DAY), sub: { plan: "desk", status: "active", provider: "stripe", current_period_end: ahead(10 * DAY) } },
};
const settings = (user_id: string, o: Row = {}): Row => ({
  user_id, scout_interval_minutes: 1440, last_sweep_at: null, news_source: "All", news_focus: "", brief_email_enabled: true,
  push_enabled: true, voices: "", watch_enabled: true, ...o,
});

const MARKET = { movers: [], losers: [], mostActive: [], sectors: [], macro: [], commodities: [], fx: [], insiders: [] };
/** Accounts no real plan stands behind, sorting before every one above. */
const strangers = (n: number, o: Row = {}) => Array.from({ length: n }, (_, i) => settings(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, o));
/** More paying members with a footprint. */
function addMembers(n: number, o: Row = {}): string[] {
  return Array.from({ length: n }, (_, i) => {
    const id = `77777777-7777-4777-8777-${String(i).padStart(12, "0")}`;
    ACCOUNTS[id] = { ...ACCOUNTS[PRO], email: `m${i}@x.test` };
    db.rows("settings").push(settings(id, o));
    db.rows("user_events").push({ user_id: id });
    return id;
  });
}
const setting = (id: string) => db.rows("settings").find((r) => r.user_id === id)!;
const never = () => new Promise<never>(() => {});
const routeOf = (call: unknown[]) => (call[5] as { route: string }).route;

let db: FakeDb;
const saved: Record<string, string | undefined> = {};
const ENV_KEYS = ["CRON_SECRET", "HOUSE_USER_ID", "ADMIN_EMAILS", "ADVICE_EMAILS"];

function seed() {
  db = new FakeDb(ALL);
  db.tables.settings = [
    settings(PRO), settings(FREE), settings(TRIAL), settings(RACED),
    settings(HOUSE, { scout_interval_minutes: 0, brief_email_enabled: true }), // toggle OFF — still swept
    settings(NOTDUE, { last_sweep_at: ago(60 * 60_000) }),
  ];
  // Footprints: TRIAL has none (an account from the app that shares this database).
  db.tables.watchlist = [{ id: "w1", user_id: PRO, symbol: "CCJ", asset_class: "Equity / Stock" }];
  db.tables.user_events = [{ user_id: FREE }, { user_id: RACED }, { user_id: NOTDUE }];
  db.tables.chat_messages = [];
  db.tables.themes = [];
  db.tables.news_items = [];
  db.tables.daily_briefs = [];
  db.tables.subscriptions = [];
  db.tables.profiles = [];
  db.rpcs.cron_accounts = ({ p_ids }) => {
    // Another run claims RACED between our settings read and our claim.
    const raced = db.rows("settings").find((r) => r.user_id === RACED);
    if (raced) raced.last_sweep_at = new Date().toISOString();
    return (p_ids as string[]).filter((id) => ACCOUNTS[id]).map((id) => {
      const a = ACCOUNTS[id];
      return {
        user_id: id, email: a.email, created_at: a.created_at,
        plan: a.sub?.plan ?? null, status: a.sub?.status ?? null, provider: a.sub?.provider ?? null,
        current_period_end: a.sub?.current_period_end ?? null, cancel_at_period_end: false, billing_interval: "month",
      };
    });
  };
  db.rpcs.replace_scout_picks = () => null;
  db.rpcs.replace_news = () => null;
  h.admin = Object.assign(db, { auth: { admin: { getUserById: vi.fn(async (id: string) => ({ data: { user: { email: ACCOUNTS[id]?.email ?? null } } })) } } });
}

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.CRON_SECRET = "cron_secret";
  process.env.HOUSE_USER_ID = HOUSE;
  delete process.env.ADMIN_EMAILS;
  delete process.env.ADVICE_EMAILS;
  Object.values(m).forEach((f) => f.mockReset());
  m.askCheap.mockResolvedValue("");
  m.generateBrief.mockResolvedValue(BRIEF);
  m.notifyUser.mockResolvedValue(1);
  m.sendBriefEmail.mockResolvedValue(true);
  m.sendKillAlertEmail.mockResolvedValue(true);
  m.recordCalls.mockResolvedValue(undefined);
  m.getCachedSeriesMany.mockResolvedValue(new Map());
  m.readMarketWide.mockResolvedValue(MARKET);
  m.gradeCalls.mockResolvedValue({ graded: 3, finalized: 1, healed: 0, voided: 0 });
  m.gradeForecasts.mockResolvedValue({ graded: 2 });
  seed();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  vi.restoreAllMocks();
});

const run = (route: (r: Request) => Promise<Response>, auth = "Bearer cron_secret") =>
  route(new Request("https://bacon.test/api/cron/x", { headers: { Authorization: auth } }));
const sweptIds = () => m.generateBrief.mock.calls.map((c) => (c[1] as { userId: string }).userId).sort();

describe("GET /api/cron/sweep", () => {
  it("keeps the CRON_SECRET guard", async () => {
    expect((await run(sweep, "Bearer nope")).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await run(sweep, "Bearer undefined")).status).toBe(401);
    expect(m.generateBrief).not.toHaveBeenCalled();
  });

  it("sweeps only entitled accounts with a footprint — plus the house account, always", async () => {
    const body = await (await run(sweep)).json();
    expect(sweptIds()).toEqual([PRO, HOUSE].sort());
    expect(body).toMatchObject({ ok: true, swept: 2, unentitled: 1, skipped: 1, raced: 1, failed: 0, briefs: 2, via: "rpc" });
    // One RPC resolved every due account's plan.
    expect(db.rpcCalls.filter((c) => c.name === "cron_accounts")).toHaveLength(1);
  });

  it("claims each swept account by advancing last_sweep_at", async () => {
    await run(sweep);
    const at = (id: string) => db.rows("settings").find((r) => r.user_id === id)?.last_sweep_at;
    expect(at(PRO)).toBeTruthy();
    expect(at(HOUSE)).toBeTruthy();
    expect(at(FREE)).toBeNull(); // free accounts aren't claimed — nothing ran for them
  });

  it("delivers the brief by email and push only where the plan includes it", async () => {
    const body = await (await run(sweep)).json();
    expect(body).toMatchObject({ emailed: 1, pushed: 1 });
    expect(m.sendBriefEmail).toHaveBeenCalledTimes(1);
    expect(m.sendBriefEmail.mock.calls[0][0]).toBe("pro@x.test");
    expect(m.notifyUser).toHaveBeenCalledTimes(1);
    expect(m.notifyUser).toHaveBeenCalledWith(PRO, { title: "Your brief is ready", body: "Cameco (CCJ) and 1 more idea in today's brief.", path: "/", kind: "brief" });
  });

  describe("the email", () => {
    const today = () => new Date().toISOString().slice(0, 10);
    const label = () => new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
    const CCJ = { ticker: "CCJ", bars: [{ date: "2026-10-09", close: 90 }, { date: "2026-10-08", close: 80 }] };
    const sent = () => m.sendBriefEmail.mock.calls[0] as [string, DailyBrief, string, PriceMap];

    it("gets the brief as the app shows it, dated, compared with the last one, with prices", async () => {
      const yesterday = ago(DAY).slice(0, 10);
      db.tables.daily_briefs = [{ id: "old", user_id: PRO, brief_date: yesterday, intro: "", caveat: "c", kill_alert: null, items: [{ name: "Cameco", ticker: "CCJ", thesis: "t", signals: "s", action: "Buy", checks: "Confirm: c · Kill: k" }] }];
      m.getCachedSeriesMany.mockResolvedValue(new Map([["CCJ", CCJ]]));
      await run(sweep);
      const [, brief, date, prices] = sent();
      expect(brief.briefDate).toBe(today());
      expect(date).toBe(label());
      expect(brief.items.map((o) => [o.name, o.status, o.firstFlagged])).toEqual([["Cameco", "standing", yesterday], ["Copper", "new", today()]]);
      expect(brief.changes).toMatchObject({ since: yesterday, newCount: 1, standingCount: 1 });
      expect(prices.CCJ).toMatchObject({ last: 90, changePct: 12.5 });
    });

    // The operator's account is the one whose briefs carry levels.
    it("never carries an entry, stop or size, the operator's included", async () => {
      process.env.ADMIN_EMAILS = "pro@x.test";
      process.env.ADVICE_EMAILS = "pro@x.test";
      m.generateBrief.mockResolvedValue({ ...BRIEF, items: [{ ...item("Cameco", "CCJ"), entry: "LEVEL-44", stop: "LEVEL-40", size: "LEVEL-3%" }] });
      await run(sweep);
      expect(JSON.stringify(db.rows("daily_briefs"))).toContain("LEVEL-44");   // kept where the app reads it
      const [to, brief] = sent();
      expect(to).toBe("pro@x.test");
      expect(brief.items).toHaveLength(1);
      for (const k of ["entry", "stop", "size"]) expect(brief.items[0]).not.toHaveProperty(k);
      expect(JSON.stringify(m.sendBriefEmail.mock.calls)).not.toContain("LEVEL-");
    });

    it("still goes out when prices fail", async () => {
      m.getCachedSeriesMany.mockRejectedValue(new Error("prices down"));
      expect(await (await run(sweep)).json()).toMatchObject({ emailed: 1 });
      expect(sent()[1].items).toHaveLength(2);
      expect(sent()[3]).toEqual({});
    });

    it("doesn't wait for slow prices", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        m.getCachedSeriesMany.mockReturnValue(new Promise(() => {}));
        const res = pricesForEmail(db.asClient(), { ...emptyBrief(), items: [{ symbol: "CCJ" } as Idea] });
        await vi.advanceTimersByTimeAsync(3_000);
        expect(await res).toEqual({});
      } finally { vi.useRealTimers(); }
    });
  });

  // Today reads daily_briefs: a notification sent without it would open yesterday's brief.
  it("bounds what a member's own rows can add to the night's AI bill", async () => {
    // Written straight to the database, past the app's own limits.
    db.tables.themes = Array.from({ length: 400 }, (_, i) => ({ id: `t${i}`, user_id: PRO, label: `theme ${i} `.repeat(60) }));
    Object.assign(db.rows("settings").find((r) => r.user_id === PRO)!, { news_focus: "f".repeat(50_000), news_source: "s".repeat(50_000), voices: "v".repeat(50_000) });
    await run(sweep);
    const input = m.generateBrief.mock.calls.map((c) => c[0]).find((c) => c.audience === "personal")!;
    expect(input.themes).toHaveLength(10);
    expect(Math.max(...input.themes.map((t: string) => t.length))).toBeLessThanOrEqual(80);
    expect(input.voices.join("").length).toBeLessThanOrEqual(8 * 40);
    const sent = m.askCheap.mock.calls.map((c) => JSON.stringify(c)).sort((a, b) => b.length - a.length);
    expect(sent[0].length).toBeLessThan(12_000);
  });

  it("doesn't notify when the brief itself couldn't be saved", async () => {
    const from = db.from.bind(db);
    db.from = (table: string) => {
      const q = from(table);
      if (table === "daily_briefs") q.upsert = () => Promise.resolve({ data: null, error: { message: "boom" } }) as never;
      return q;
    };
    expect(await (await run(sweep)).json()).toMatchObject({ swept: 2, briefs: 0, pushed: 0, emailed: 0 });
    expect(m.sendBriefEmail).not.toHaveBeenCalled();
    expect(m.notifyUser).not.toHaveBeenCalled();
    // Nobody saw it, so it leaves no calls behind, and the member is still due.
    expect(m.recordCalls).not.toHaveBeenCalled();
    expect(setting(PRO).last_sweep_at).toBeNull();
  });

  it("respects the email opt-in and the push switch", async () => {
    const pro = db.rows("settings").find((r) => r.user_id === PRO)!;
    pro.brief_email_enabled = false;
    pro.push_enabled = false;
    await run(sweep);
    expect(m.sendBriefEmail).not.toHaveBeenCalled();
    expect(m.notifyUser).not.toHaveBeenCalled();
  });

  it("doesn't notify when the brief couldn't be saved to the feed", async () => {
    db.rpcs.replace_scout_picks = () => ({ data: null, error: { message: "boom" } });
    const body = await (await run(sweep)).json();
    expect(body).toMatchObject({ swept: 2, briefs: 0, pushed: 0, emailed: 0 });
    expect(m.notifyUser).not.toHaveBeenCalled();
    expect(m.sendBriefEmail).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining("no brief written"));   // it was, and Today shows it
  });

  it("one account's failure doesn't stop the others", async () => {
    m.generateBrief.mockImplementation(async (_b: unknown, meta: { userId: string }) => {
      if (meta.userId === PRO) throw new Error("model down");
      return BRIEF;
    });
    const body = await (await run(sweep)).json();
    // generateBrief failures degrade to "no brief" for that user, not a failed run.
    expect(body).toMatchObject({ ok: true, swept: 2, briefs: 1 });
  });

  it("before the cron_accounts RPC exists, resolves plans per account and still gates", async () => {
    delete db.rpcs.cron_accounts;
    const raced = db.rows("settings").find((r) => r.user_id === RACED)!;
    raced.last_sweep_at = ago(60 * 60_000); // not due; keep this run simple
    db.tables.subscriptions = [{ user_id: PRO, plan: "pro", status: "active", provider: "stripe", current_period_end: ahead(10 * DAY) }];
    db.tables.profiles = ALL.map((id) => ({ id, created_at: ACCOUNTS[id].created_at }));
    const body = await (await run(sweep)).json();
    expect(body.via).toBe("fallback");
    expect(sweptIds()).toEqual([PRO, HOUSE].sort());
  });

  it("returns early when nobody is due", async () => {
    db.tables.settings = [settings(PRO, { last_sweep_at: ago(60_000) }), settings(HOUSE, { last_sweep_at: ago(60_000) })];
    const body = await (await run(sweep)).json();
    expect(body).toEqual({ ok: true, swept: 0 });
    expect(m.generateBrief).not.toHaveBeenCalled();
  });

  describe("when something is slow", () => {
    beforeEach(() => { vi.useFakeTimers(); seed(); });

    it("saves, files and delivers the brief without waiting for the headlines", async () => {
      m.askCheap.mockImplementation((...a: unknown[]) => (routeOf(a) === "sweep:news" ? never() : Promise.resolve("")));
      const res = run(sweep);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(db.rows("daily_briefs").map((b) => b.user_id).sort()).toEqual([PRO, HOUSE].sort());
      expect(m.recordCalls).toHaveBeenCalledTimes(2);
      expect(m.sendBriefEmail).toHaveBeenCalledTimes(1);
      expect(m.notifyUser).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await (await res).json()).toMatchObject({ swept: 2, briefs: 2 });
    });

    it("doesn't hold everyone up for the movers", async () => {
      m.readMarketWide.mockResolvedValue({ ...MARKET, movers: [{ ticker: "CCJ", name: "Cameco", changePct: "+9%" }] });
      m.askCheap.mockImplementation((...a: unknown[]) => (routeOf(a) === "sweep:movers" ? never() : Promise.resolve("")));
      const res = run(sweep);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await (await res).json()).toMatchObject({ swept: 2, briefs: 2 });
    });

    it("gives up on a brief that never comes in time to leave the member due", async () => {
      m.generateBrief.mockImplementation(never);
      const res = run(sweep);
      await vi.advanceTimersByTimeAsync(280_000);
      expect(await (await res).json()).toMatchObject({ swept: 2, briefs: 0 });
      expect(setting(PRO).last_sweep_at).toBeNull();
    });

    it("runs the house account first, and says who has to wait for the next run", async () => {
      addMembers(6, { last_sweep_at: ago(48 * 60 * 60_000) });
      setting(HOUSE).last_sweep_at = ago(23 * 60 * 60_000);
      m.generateBrief.mockImplementation(async () => { vi.setSystemTime(Date.now() + 100_000); return BRIEF; });
      const body = await (await run(sweep)).json();
      expect((m.generateBrief.mock.calls[0][1] as { userId: string }).userId).toBe(HOUSE);
      expect(body.deferred).toBeGreaterThan(0);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining(`${body.deferred} account(s)`));
    });
  });

  describe("a second run the same day", () => {
    it("is scheduled twice more, each entry once a day", () => {
      const { crons } = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
      expect(crons.filter((c) => c.path === "/api/cron/sweep").map((c) => c.schedule)).toEqual(["0 13 * * *", "20 13 * * *", "40 13 * * *"]);
    });

    it("writes the brief that failed the first time, and delivers it once", async () => {
      const before = ago(24 * 60 * 60_000);
      setting(PRO).last_sweep_at = before;
      m.generateBrief.mockRejectedValue(new Error("model down"));
      expect(await (await run(sweep)).json()).toMatchObject({ swept: 2, briefs: 0 });
      expect(setting(PRO).last_sweep_at).toBe(before);
      expect(m.recordCalls).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("no brief written for 2 account(s)"));

      m.generateBrief.mockResolvedValue(BRIEF);
      expect(await (await run(sweep)).json()).toMatchObject({ swept: 2, briefs: 2, emailed: 1, pushed: 1 });
      expect(await (await run(sweep)).json()).toMatchObject({ swept: 0 });
      expect(m.sendBriefEmail).toHaveBeenCalledTimes(1);
      expect(m.notifyUser).toHaveBeenCalledTimes(1);
    });

    it("never writes a second brief over one that was saved, even if it couldn't be delivered", async () => {
      db.rpcs.replace_scout_picks = () => ({ data: null, error: { message: "boom" } });
      await run(sweep);
      expect(db.rows("daily_briefs")).toHaveLength(2);
      expect(await (await run(sweep)).json()).toMatchObject({ swept: 0 });
      expect(m.generateBrief).toHaveBeenCalledTimes(2);
    });

    it("leaves alone a member whose own cadence is shorter than a day", async () => {
      Object.assign(setting(PRO), { scout_interval_minutes: 10, last_sweep_at: ago(20 * 60_000) });
      await run(sweep);
      expect(sweptIds()).toEqual([HOUSE]);
    });
  });

  describe("a brief written earlier today", () => {
    const today = () => new Date().toISOString().slice(0, 10);
    const asked = (user_id: string, hours: number): Row => ({
      id: `d-${user_id}`, user_id, brief_date: today(), created_at: ago(hours * 60 * 60_000), intro: "Mine.", caveat: "c", items: [{ name: "Nike", ticker: "NKE" }],
      kill_alert: { items: [{ ticker: "NKE", name: "Nike", why: "x" }] }, roi: { invested: 1 }, reviewed_at: ago(1),
    });

    it("is kept and delivered when the member asked for it, while the rest of the night's work still runs", async () => {
      const whole = { name: "Nike", ticker: "NKE", thesis: "t", action: "Buy", checks: "Confirm: c · Kill: k" };
      db.tables.daily_briefs = [{ ...asked(PRO, 5), items: [whole] }];
      expect(await (await run(sweep)).json()).toMatchObject({ swept: 2, briefs: 1, kept: 1, emailed: 1, pushed: 1 });
      expect((m.sendBriefEmail.mock.calls[0][1] as DailyBrief).items.map((o) => o.name)).toEqual(["Nike"]);
      expect(m.notifyUser).toHaveBeenCalledWith(PRO, expect.objectContaining({ body: "Nike (NKE) — today's one idea." }));
      expect(sweptIds()).toEqual([HOUSE]);
      expect(db.rows("daily_briefs").find((b) => b.user_id === PRO)).toMatchObject({ intro: "Mine.", kill_alert: { items: [{ ticker: "NKE" }] } });
      expect(m.askCheap.mock.calls.map(routeOf)).toContain("sweep:track");
      expect(setting(PRO).last_sweep_at).toBeTruthy();
      expect(console.error).not.toHaveBeenCalled();
      await run(sweep);
      expect(m.sendBriefEmail).toHaveBeenCalledTimes(1);
      expect(m.notifyUser).toHaveBeenCalledTimes(1);
    });

    it("is replaced when it is older or the house's own, along with what was said about the old ideas", async () => {
      db.tables.daily_briefs = [asked(PRO, 13), asked(HOUSE, 1)];
      expect(await (await run(sweep)).json()).toMatchObject({ briefs: 2, kept: 0 });
      for (const b of db.rows("daily_briefs")) expect(b).toMatchObject({ intro: "Intro.", kill_alert: null, roi: null, reviewed_at: null });
    });
  });

  it("keeps a followed name's last good note when the reply can't be read", async () => {
    Object.assign(db.rows("watchlist")[0], { update_text: "Yesterday's good note.", watch_text: "Earnings", lean: "mixed", last_scan_at: "2026-12-20T13:00:00.000Z" });
    m.askCheap.mockResolvedValue("Cameco had a quiet few weeks and nothing much was reported.");
    await run(sweep);
    expect(db.rows("watchlist")[0]).toMatchObject({ update_text: "Yesterday's good note.", watch_text: "Earnings", lean: "mixed", status: "error", last_scan_at: "2026-12-20T13:00:00.000Z" });
  });

  it("gets round to every followed name, even when some can never be checked", async () => {
    vi.useFakeTimers();
    seed();
    db.tables.settings = [settings(PRO)];
    const name = (symbol: string): Row => ({ id: symbol, user_id: PRO, symbol, asset_class: "Equity / Stock", status: "pending", last_scan_at: null });
    db.tables.watchlist = [...["BADA", "BADB", "BADC", "BADD", "BADE", "BADF", "BADG"], "CCJ", "NKE", "EQT"].map(name);
    const tried: string[] = [];
    m.askCheap.mockImplementation(async (...a: unknown[]) => {
      if (routeOf(a) !== "sweep:track") return "";
      const symbol = /Asset: (\w+)/.exec((a[1] as { content: string }[])[0].content)![1];
      tried.push(symbol);
      return symbol.startsWith("BAD") ? "I couldn't find anything." : "===UPDATE===\nOrders rose.\n===LEAN===\nConstructive — orders rose";
    });
    for (let night = 0; night < 8; night++) { await run(sweep); vi.setSystemTime(Date.now() + DAY); }
    for (const id of ["CCJ", "NKE", "EQT"]) {
      expect(db.rows("watchlist").find((w) => w.id === id)).toMatchObject({ status: "ok", update_text: "Orders rose." });
      expect(tried.filter((s) => s === id).length).toBeGreaterThan(3);
    }
    expect(new Set(tried).size).toBe(10);   // the failing ones keep getting a turn too
    expect(tried).toHaveLength(8 * 6);
  });

  it("keeps the last theme picks on a night the theme search fails", async () => {
    db.tables.themes = [{ user_id: PRO, label: "uranium" }];
    const kinds = () => db.rpcCalls.filter((c) => c.name === "replace_scout_picks" && c.args.p_user === PRO).map((c) => c.args.p_kinds);
    m.askCheap.mockImplementation(async (...a: unknown[]) => { if (routeOf(a) === "sweep:scout") throw new Error("down"); return ""; });
    await run(sweep);
    expect(kinds()).toEqual([["opportunity", "brief-intro"], ["mover"]]);
  });

  it("gives the brief the day's community reading", async () => {
    m.readMarketWide.mockResolvedValue({ ...MARKET, pulse: { text: "CCJ is loud today", crowding: {} } });
    await run(sweep);
    expect(m.generateBrief.mock.calls[0][0]).toMatchObject({ pulse: "CCJ is loud today" });
  });

  it("tells the brief every name the member follows, and how the member's own calls did", async () => {
    db.tables.watchlist = Array.from({ length: 12 }, (_, i) => ({ id: `w${i}`, user_id: PRO, symbol: `SYM${i}`, asset_class: "Equity / Stock" }));
    const graded = (user_id: string, i: number, hit: boolean): Row => ({
      user_id, instrument: `G${i}`, action: "Buy", source: "brief", crowded: null, conviction: 4, actual_pct: hit ? 5 : -5, bench_pct: 1, direction_hit: hit,
      target_err_pct: null, target_text: null, created_at: ago((40 + i) * DAY), horizon_date: ago(DAY).slice(0, 10), graded_symbol: `G${i}`,
    });
    db.tables.calls = [...Array.from({ length: 12 }, (_, i) => graded(PRO, i, true)), ...Array.from({ length: 12 }, (_, i) => graded(NOTDUE, 50 + i, false))];
    await run(sweep);
    const given = m.generateBrief.mock.calls.find((c) => (c[1] as { userId: string }).userId === PRO)![0] as { tracked: string[]; calibration: string };
    expect(given.tracked).toHaveLength(12);
    expect(given.calibration).toContain("100%");   // only their own, all of which came good
  });

  it("reaches a paying member past the first thousand accounts", async () => {
    db.tables.settings = [...strangers(1_200), settings(PRO)];
    await run(sweep);
    expect(sweptIds()).toEqual([PRO]);
    expect(Math.max(...db.rpcCalls.filter((c) => c.name === "cron_accounts").map((c) => (c.args.p_ids as string[]).length))).toBeLessThanOrEqual(500);
  });
});

describe("GET /api/cron/watch", () => {
  const killText = "@@KILL@@\nticker: CCJ\nwhy: A restart was pulled forward.\n===NOTE===\nChecked public reporting.";
  const brief = (user_id: string, kill_alert: Row | null = null): Row => ({
    id: `b-${user_id}`, user_id, brief_date: ago(DAY).slice(0, 10), kill_alert,
    items: [{ name: "Cameco", ticker: "CCJ", thesis: "t", checks: "Confirm: x · Kill: restart pulled forward", verdict: null }],
  });
  beforeEach(() => {
    db.tables.daily_briefs = [brief(PRO), brief(FREE), brief(HOUSE)];
    db.tables.settings = [settings(PRO), settings(FREE), settings(HOUSE)];
    db.tables.billing_events = [
      { id: "evt_old", provider: "stripe", type: "invoice.paid", received_at: ago(120 * DAY) },
      { id: "evt_new", provider: "stripe", type: "invoice.paid", received_at: ago(DAY) },
    ];
    db.tables.user_events = [];
    m.askCheap.mockResolvedValue(killText);
  });

  it("keeps the CRON_SECRET guard", async () => {
    expect((await run(watch, "Bearer nope")).status).toBe(401);
    expect(m.gradeCalls).not.toHaveBeenCalled();
  });

  it("grades every account's calls and checks the shared brief, even when nobody asked to be alerted", async () => {
    db.tables.settings = [settings(HOUSE, { watch_enabled: false })];
    const body = await (await run(watch)).json();
    expect(m.gradeCalls).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({ ok: true, watched: 1, alerts: 1, pushed: 0, graded: 3, finalized: 1, forecastsGraded: 2 });
    expect(db.rows("daily_briefs").find((b) => b.user_id === HOUSE)?.kill_alert).toMatchObject({ items: [{ ticker: "CCJ" }] });
    expect(m.sendKillAlertEmail).not.toHaveBeenCalled();
  });

  it("settles a price condition from the closes, without asking the model", async () => {
    db.tables.settings = [settings(PRO)];
    db.tables.daily_briefs = [{ ...brief(PRO), items: [{ name: "Cameco", ticker: "CCJ", thesis: "t", checks: "Confirm: x · Kill: CCJ closes below $45" }] }];
    const bar = (back: number, close: number) => ({ date: ago(back * DAY).slice(0, 10), close });
    m.getCachedSeriesMany.mockResolvedValue(new Map([["CCJ", { ticker: "CCJ", bars: [bar(0, 44.1), bar(1, 46), bar(2, 50)] }]]));
    expect(await (await run(watch)).json()).toMatchObject({ watched: 1, alerts: 1, pushed: 1 });
    expect(m.askCheap).not.toHaveBeenCalled();
    expect(JSON.stringify(db.rows("daily_briefs")[0].kill_alert)).toContain("Cameco closed at $44.10");
  });

  it("watches only kill_watch plans (and the house), and pushes a new kill to /track-record", async () => {
    const body = await (await run(watch)).json();
    expect(body).toMatchObject({ ok: true, watched: 2, alerts: 2, unentitled: 1, pushed: 1, graded: 3 });
    const routes = m.askCheap.mock.calls.map((c) => (c[5] as { userId: string }).userId).sort();
    expect(routes).toEqual([PRO, HOUSE].sort());
    expect(m.notifyUser).toHaveBeenCalledTimes(1);
    expect(m.notifyUser).toHaveBeenCalledWith(PRO, {
      title: "CCJ looks wrong now", body: "What would prove the idea wrong may have happened. Look again before relying on it.", path: "/track-record", kind: "kill",
    });
    expect(db.rows("daily_briefs").find((b) => b.user_id === PRO)?.kill_alert).toMatchObject({ items: [{ ticker: "CCJ", name: "Cameco" }] });
    expect(m.sendKillAlertEmail).toHaveBeenCalledTimes(1);
    expect(m.sendKillAlertEmail.mock.calls[0][0]).toBe("pro@x.test");
    expect(m.sendKillAlertEmail.mock.calls[0][2]).toMatch(/^[A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}$/);
  });

  it("sends what the closes proved when the rest gets no answer, and keeps last night's alerts", async () => {
    const bar = (back: number, close: number) => ({ date: ago(back * DAY).slice(0, 10), close });
    const item = (name: string, ticker: string, kill: string) => ({ name, ticker, cls: "Equity / Stock", thesis: "t", checks: `Confirm: x · Kill: ${kill}` });
    db.tables.settings = [settings(PRO)];
    db.tables.daily_briefs = [{ ...brief(PRO, { at: ago(DAY), items: [{ ticker: "NKE", name: "Nike", why: "x" }] }), items: [item("Cameco", "CCJ", "CCJ closes below $45"), item("Nike", "NKE", "The CEO leaves")] }];
    m.getCachedSeriesMany.mockResolvedValue(new Map([["CCJ", { ticker: "CCJ", bars: [bar(0, 44.1), bar(1, 46), bar(2, 50)] }]]));
    m.askCheap.mockRejectedValue(new Error("model down"));
    expect(await (await run(watch)).json()).toMatchObject({ watched: 0, alerts: 1, pushed: 1 });
    expect(db.rows("daily_briefs")[0].kill_alert).toMatchObject({ items: [{ ticker: "NKE", why: "x" }, { ticker: "CCJ" }] });
  });

  it("doesn't push the same standing kill again the next morning", async () => {
    db.tables.daily_briefs = [brief(PRO, { at: ago(DAY), items: [{ ticker: "CCJ", name: "Cameco", why: "x" }] })];
    await run(watch);
    expect(m.notifyUser).not.toHaveBeenCalled();
  });

  describe("what it says, and how often", () => {
    const day = (back: number) => ago(back * DAY).slice(0, 10);
    const idea = (name: string, ticker: string, o: Row = {}): Row => ({ name, ticker, cls: "Equity / Stock", thesis: "t", checks: "Confirm: x · Kill: y", ...o });
    const dated = (back: number, ...items: Row[]): Row => ({ id: `b${back}`, user_id: PRO, brief_date: day(back), kill_alert: null, items });
    const alert = (ticker: string, why = "It happened: Reuters, Dec 20.") => `@@KILL@@\nticker: ${ticker}\nwhy: ${why}\n`;
    const alertOf = (id: string) => db.rows("daily_briefs").find((b) => b.id === id)?.kill_alert;
    const listed = () => m.askCheap.mock.calls.map((c) => (c[1] as { content: string }[])[0].content);
    beforeEach(() => { db.tables.settings = [settings(PRO)]; db.tables.calls = []; });

    it("tells a member once about one event, however many briefs carry the idea", async () => {
      db.tables.daily_briefs = [dated(2, idea("Cameco", "CCJ"))];
      await run(watch);
      await run(watch);
      for (const back of [1, 0]) { db.rows("daily_briefs").push(dated(back, idea("Cameco", "CCJ"))); await run(watch); }
      expect(m.sendKillAlertEmail).toHaveBeenCalledTimes(1);
      expect(m.notifyUser).toHaveBeenCalledTimes(1);
      expect(alertOf("b0")).toMatchObject({ items: [{ ticker: "CCJ" }] });   // the app still shows it on today's brief
    });

    it("emails only what is new", async () => {
      db.tables.daily_briefs = [{ ...dated(1, idea("Cameco", "CCJ")), kill_alert: { items: [{ ticker: "CCJ", name: "Cameco", why: "x" }] } }, dated(0, idea("Cameco", "CCJ"), idea("Nike", "NKE"))];
      m.askCheap.mockResolvedValue(alert("CCJ") + alert("NKE"));
      await run(watch);
      expect(m.sendKillAlertEmail.mock.calls[0][1]).toEqual([{ ticker: "NKE", name: "Nike", why: "It happened: Reuters, Dec 20." }]);
    });

    it("stays quiet when the reply says nothing happened", async () => {
      db.tables.daily_briefs = [dated(0, idea("Cameco", "CCJ"))];
      m.askCheap.mockResolvedValue(alert("None", "No kill conditions were triggered.") + alert("CCJ", "Not triggered: output is unchanged."));
      expect(await (await run(watch)).json()).toMatchObject({ watched: 1, alerts: 0, pushed: 0 });
      expect(m.sendKillAlertEmail).not.toHaveBeenCalled();
      expect(alertOf("b0")).toBeNull();
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/2 answer\(s\) not used.*None, CCJ/));
    });

    it("puts the news on the right idea when one ticker is inside another", async () => {
      db.tables.daily_briefs = [dated(0, idea("Caterpillar", "CAT"), idea("Citigroup", "C"))];
      m.askCheap.mockResolvedValue(alert("C"));
      await run(watch);
      expect(alertOf("b0")).toMatchObject({ items: [{ ticker: "C", name: "Citigroup" }] });
    });

    it("keeps watching an idea that left the brief while its call is open, in the one question", async () => {
      db.tables.daily_briefs = [
        dated(1, idea("Copper", "HG", { cls: "Commodity" })),
        dated(3, idea("Copper", "HG", { cls: "Commodity" }), idea("Cameco", "CCJ"), idea("Nike", "NKE"), idea("Settled", "XOM")),
      ];
      const call = (instrument: string, o: Row = {}): Row => ({ user_id: PRO, instrument, graded_symbol: null, graded_at: null, horizon_date: ahead(40 * DAY).slice(0, 10), ...o });
      db.tables.calls = [call("HG"), call("Cameco Corp", { graded_symbol: "CCJ" }), call("NKE"), call("XOM", { graded_at: ago(DAY) })];
      expect(await (await run(watch)).json()).toMatchObject({ watched: 1, alerts: 1 });
      expect(m.askCheap).toHaveBeenCalledTimes(1);
      expect(listed()[0]).toMatch(/1\. Copper \(HG\)[^]*2\. Cameco \(CCJ\)[^]*3\. Nike \(NKE\)/);
      expect(listed()[0]).not.toContain("XOM");
      // On the brief that carried it, where a reader opening the alert will look.
      expect(alertOf("b3")).toMatchObject({ items: [{ ticker: "CCJ", name: "Cameco" }] });
      expect(alertOf("b1")).toBeNull();
      expect(m.notifyUser).toHaveBeenCalledTimes(1);

      // Told once: it isn't asked about, or announced, again.
      await run(watch);
      expect(listed()[1]).not.toContain("CCJ");
      expect(m.notifyUser).toHaveBeenCalledTimes(1);
      expect(alertOf("b3")).toMatchObject({ items: [{ ticker: "CCJ" }] });
    });

    it("dates each alert on an older brief by the night it was found", async () => {
      const then = ago(9 * DAY);
      db.tables.daily_briefs = [dated(1, idea("Copper", "HG", { cls: "Commodity" })), { ...dated(12, idea("Nike", "NKE"), idea("Cameco", "CCJ")), kill_alert: { at: then, note: "n", items: [{ ticker: "NKE", name: "Nike", why: "x" }] } }];
      db.tables.calls = [{ user_id: PRO, instrument: "CCJ", graded_symbol: "CCJ", graded_at: null, horizon_date: ahead(40 * DAY).slice(0, 10) }];
      await run(watch);
      const shown = activeKills(db.rows("daily_briefs") as unknown as BriefRow[]).map((k) => [k.item.ticker, k.at?.slice(0, 10)]);
      expect(shown).toEqual([["NKE", then.slice(0, 10)], ["CCJ", day(0)]]);
    });

    it("tells the member what could be saved, and the rest the next night", async () => {
      db.tables.daily_briefs = [dated(1, idea("Nike", "NKE")), dated(3, idea("Cameco", "CCJ"))];
      db.tables.calls = [{ user_id: PRO, instrument: "CCJ", graded_symbol: "CCJ", graded_at: null, horizon_date: ahead(40 * DAY).slice(0, 10) }];
      m.askCheap.mockResolvedValue(alert("NKE") + alert("CCJ"));
      const from = db.from.bind(db);
      db.from = (table: string) => {
        const q = from(table);
        if (table === "daily_briefs") q.update = (() => ({ eq: async (_c: string, id: string) => (id === "b3" ? { error: { message: "boom" } } : from(table).update({ kill_alert: { at: ago(0), items: [{ ticker: "NKE", name: "Nike", why: "x" }] } }).eq("id", id)) })) as never;
        return q;
      };
      await run(watch);
      db.from = from;
      await run(watch);
      expect(m.sendKillAlertEmail.mock.calls.map((c) => (c[1] as { ticker: string }[]).map((k) => k.ticker))).toEqual([["NKE"], ["CCJ"]]);
    });

    it("leaves a trace when the email doesn't go out", async () => {
      db.tables.daily_briefs = [dated(0, idea("Cameco", "CCJ"))];
      m.sendKillAlertEmail.mockResolvedValue(false);
      await run(watch);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("kill email"));
    });

    it("stops watching once a month has passed without a new brief", async () => {
      db.tables.daily_briefs = [dated(31, idea("Cameco", "CCJ"))];
      expect(await (await run(watch)).json()).toMatchObject({ watched: 0, alerts: 0 });
      expect(m.askCheap).not.toHaveBeenCalled();
    });

    it("watches at most twelve ideas, the newest", async () => {
      const code = (n: number) => `Q${String.fromCharCode(65 + Math.floor(n / 26), 65 + (n % 26))}`;
      db.tables.daily_briefs = Array.from({ length: 5 }, (_, b) => dated(b, ...Array.from({ length: 4 }, (_, i) => idea(`Name ${code(b * 4 + i)}`, code(b * 4 + i)))));
      db.tables.calls = Array.from({ length: 20 }, (_, n) => ({ user_id: PRO, instrument: code(n), graded_symbol: null, graded_at: null, horizon_date: ahead(40 * DAY).slice(0, 10) }));
      m.askCheap.mockResolvedValue("===ALERTS===\n===NOTE===\nNothing triggered.");
      await run(watch);
      expect(listed()[0].match(/^\d+\. .*$/gm)).toHaveLength(12);
      expect(listed()[0]).toContain(code(11));
      expect(listed()[0]).not.toContain(code(12));
    });
  });

  describe("with more members than one run can check", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      seed();
      db.tables.settings = [settings(HOUSE)];
      const ids = addMembers(60);
      db.tables.daily_briefs = [HOUSE, ...ids].map((id) => brief(id));
    });
    const checked = () => m.askCheap.mock.calls.map((c) => (c[5] as { userId: string }).userId);

    it("stops in time, reports who is left, and starts somewhere else the next night", async () => {
      m.askCheap.mockImplementation(async () => { vi.setSystemTime(Date.now() + 10_000); return killText; });
      const reached = new Set<string>();
      for (let night = 0; night < 4; night++) {
        vi.setSystemTime(Date.parse("2026-12-20T22:00:00Z") + night * DAY);
        m.askCheap.mockClear();
        const body = await (await run(watch)).json();
        expect(body.deferred).toBeGreaterThan(0);
        expect(body.watched + body.deferred).toBe(61);
        expect(checked()[0]).toBe(HOUSE);
        checked().forEach((id) => reached.add(id));
      }
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("left for tomorrow"));
      expect(reached.size).toBe(61);
    });

    it("gives up on one that never answers, and leaves its alert as it was", async () => {
      db.tables.settings = [settings(PRO)];
      const before = { items: [{ ticker: "CCJ", name: "Cameco", why: "x" }] };
      db.tables.daily_briefs = [brief(PRO, before)];
      m.askCheap.mockImplementation(never);
      const res = run(watch);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await (await res).json()).toMatchObject({ ok: true, watched: 0 });
      expect(db.rows("daily_briefs")[0].kill_alert).toEqual(before);
    });
  });

  it("reaches a member past the first thousand who switched it on", async () => {
    db.tables.settings = [...strangers(1_200), settings(PRO)];
    expect(await (await run(watch)).json()).toMatchObject({ watched: 2 });   // and the house, always
  });

  it("prunes the billing-event ledger past its retention", async () => {
    await run(watch);
    expect(db.rows("billing_events").map((r) => r.id)).toEqual(["evt_new"]);
  });
});

describe("GET /api/cron/warm-prices", () => {
  const code = (prefix: string, n: number) => `${prefix}${String.fromCharCode(65 + Math.floor(n / 26), 65 + (n % 26))}`;
  const today = () => ago(0).slice(0, 10);
  const row = (user_id: string, brief_date: string, items: unknown): Row => ({ user_id, brief_date, items });
  const named = (ticker: string) => ({ name: ticker, ticker, cls: "Equity / Stock" });
  const warmed = () => m.getCachedSeriesMany.mock.calls[0][1] as string[];
  beforeEach(() => { db.tables.watchlist = []; });

  it("keeps the CRON_SECRET guard", async () => {
    expect((await run(warm, "Bearer nope")).status).toBe(401);
    expect(m.getCachedSeriesMany).not.toHaveBeenCalled();
  });

  it("isn't stopped by a brief it can't read", async () => {
    db.tables.daily_briefs = [row(PRO, today(), [null, 7, { ticker: 7, name: {} }, named("CCJ")]), row(HOUSE, ago(DAY).slice(0, 10), [named("NKE")])];
    await run(warm);
    expect(warmed()).toEqual(expect.arrayContaining(["CCJ", "NKE"]));
  });

  it("leaves room for everyone, whatever one account's rows hold", async () => {
    const many = Array.from({ length: 120 }, (_, n) => n);
    db.tables.daily_briefs = [
      ...many.slice(0, 60).map((n) => row(FREE, `2099-01-${String(1 + (n % 28)).padStart(2, "0")}`, [named(code("Q", n))])),
      row(FREE, today(), many.map((n) => named(code("Z", n)))),
      row(HOUSE, ago(DAY).slice(0, 10), [named("NKE")]),
    ];
    db.tables.watchlist = [
      ...many.map((n) => ({ user_id: FREE, symbol: code("Y", n), asset_class: "Equity / Stock", last_scan_at: ago(1_000) })),
      { user_id: TRIAL, symbol: "FAKE", asset_class: "Equity / Stock", last_scan_at: ahead(DAY) },
      { user_id: PRO, symbol: "CCJ", asset_class: "Equity / Stock", last_scan_at: ago(DAY) },
      { user_id: PRO, symbol: "EQT", asset_class: "Equity / Stock", last_scan_at: null },   // followed since the last check
    ];
    await run(warm);
    expect(warmed()).toEqual(expect.arrayContaining(["NKE", "CCJ", "EQT"]));
    expect(warmed().filter((s) => /^Q[A-Z]{2}$|^FAKE$/.test(s))).toEqual([]);
    expect(warmed().filter((s) => /^Z[A-Z]{2}$/.test(s))).toHaveLength(10);
    expect(warmed().filter((s) => /^Y[A-Z]{2}$/.test(s))).toHaveLength(10);
  });
});
