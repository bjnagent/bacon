// GET /api/brief: which brief a member is shown, and that it arrives in the
// shape the screen reads (DailyBriefResponse). Lives with the Today components
// because it is the server half of the house-brief banner.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { DailyBriefResponse } from "@/lib/marketTypes";

const HOUSE = "house-0000";
const USER = "user-1111";

interface Call { table: string; eqs: Record<string, unknown> }

/** A chainable stand-in for the supabase query builder that records filters. */
function fakeDb(rowsFor: (userId: string, table: string) => unknown[], calls: Call[]) {
  return {
    from(table: string) {
      const call: Call = { table, eqs: {} };
      calls.push(call);
      const q = {
        select: () => q, in: () => q, order: () => q, limit: () => q,
        eq: (k: string, v: unknown) => { call.eqs[k] = v; return q; },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rowsFor(String(call.eqs.user_id), table), error: null }).then(res),
      };
      return q;
    },
  };
}

const stored = (name: string, ticker: string, levels = {}) => ({
  name, ticker, cls: "Equity / Stock", horizon: "4-8 weeks", thesis: "t", signals: "one | two",
  checks: "Confirm: a · Kill: b", action: "Buy — x", target: "est. 10", ...levels,
});
const brief = (user: string, brief_date: string, items: unknown[]) => ({
  id: `${user}-${brief_date}`, brief_date, created_at: `${brief_date}T03:00:00Z`, intro: "Freight is tight.\nRates rose.", caveat: "c", items, kill_alert: null,
});
const pick = (user: string, name: string, symbol: string) => ({
  id: `${user}-${symbol}`, name, symbol, asset_class: "Equity / Stock", why: "t", now_catalyst: "s", check_text: "Confirm: a · Kill: b",
  action: "Buy — x", target: "est. 10", change_pct: null, data_source: "3–6 months", kind: "opportunity", created_at: "2026-10-11T03:00:00Z",
});

/** Newest first, as the route asks for them. */
let ownBriefs: unknown[] = [];
let ownPicks: unknown[] = [];
const rows = (userId: string, table: string) => {
  if (table === "daily_briefs") {
    return userId === HOUSE
      ? [brief(HOUSE, "2026-10-11", [stored("House Co", "HSE", { stop: "40", entry: "44–46", size: "3%" })]), brief(HOUSE, "2026-10-10", [stored("House Co", "HSE")])]
      : ownBriefs;
  }
  return userId === USER ? ownPicks : [];
};

const userCalls: Call[] = [];
const adminCalls: Call[] = [];
let plan: { plan: string; source: string } = { plan: "free", source: "free" };

vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  requireUser: async () => ({ sb: fakeDb(rows, userCalls), user: { id: USER, email: "u@x.y" } }),
}));
vi.mock("@/lib/entitlements", () => ({
  getPlanState: async () => plan,
  gate: async () => ({ ok: true, refund: async () => {} }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb(rows, adminCalls) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));

beforeEach(() => { userCalls.length = 0; adminCalls.length = 0; plan = { plan: "free", source: "free" };
  ownBriefs = [brief(USER, "2026-10-11", [stored("Own Co", "OWN", { stop: "9", entry: "10", size: "2%" })])];
  ownPicks = [pick(USER, "Picks Co", "PCK")];
});
afterEach(() => { vi.unstubAllEnvs(); });

async function get() {
  const { GET } = await import("@/app/api/brief/route");
  const res = await GET();
  return { status: res.status, body: await res.json() as DailyBriefResponse };
}

describe("GET /api/brief", () => {
  it("gives a free member the house brief, without advice-mode levels", async () => {
    vi.stubEnv("HOUSE_USER_ID", HOUSE);
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.house).toBe(true);
    expect(body.brief.items.map((i) => i.name)).toEqual(["House Co"]);
    // Entry / stop / size are never broadcast to free members, even when the
    // house account's stored brief carries them.
    expect(body.brief.items[0].stop).toBeUndefined();
    expect(body.brief.items[0].entry).toBeUndefined();
    expect(body.brief.items[0].size).toBeUndefined();
    // Read through the service role, scoped to the house account only.
    expect(adminCalls.every((c) => c.eqs.user_id === HOUSE)).toBe(true);
  });

  it("gives a paying (or trialing) member their own brief", async () => {
    vi.stubEnv("HOUSE_USER_ID", HOUSE);
    plan = { plan: "pro", source: "trial" };
    const { body } = await get();
    expect(body.house).toBe(false);
    expect(body.brief.items.map((i) => i.name)).toEqual(["Own Co"]);
    expect(adminCalls).toHaveLength(0);
  });

  it("shows a member whose first brief isn't written yet the shared one, with the same fields held back", async () => {
    vi.stubEnv("HOUSE_USER_ID", HOUSE);
    plan = { plan: "pro", source: "trial" };
    ownBriefs = []; ownPicks = [];
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.house).toBe(true);
    expect(body.brief.items.map((i) => i.name)).toEqual(["House Co"]);
    expect(body.brief.items[0]).not.toHaveProperty("stop");
    expect(body.brief.items[0]).not.toHaveProperty("entry");
    expect(body.brief.items[0]).not.toHaveProperty("size");
    expect(adminCalls.every((c) => c.eqs.user_id === HOUSE)).toBe(true);
  });

  it("answers with an empty brief when there is no shared one either", async () => {
    vi.stubEnv("HOUSE_USER_ID", "");
    plan = { plan: "pro", source: "trial" };
    ownBriefs = []; ownPicks = [];
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body).toMatchObject({ house: false, brief: { items: [] } });
    expect(adminCalls).toHaveLength(0);
  });

  it("treats an unreachable billing schema as entitled (fallback), never as free", async () => {
    vi.stubEnv("HOUSE_USER_ID", HOUSE);
    plan = { plan: "desk", source: "fallback" };
    const { body } = await get();
    expect(body.house).toBe(false);
  });

  it("never falls back to another account when HOUSE_USER_ID is unset", async () => {
    vi.stubEnv("HOUSE_USER_ID", "");
    const { body } = await get();
    expect(body.house).toBe(false);
    expect(body.brief.items.map((i) => i.name)).toEqual(["Own Co"]);
    expect(adminCalls).toHaveLength(0);
    expect(userCalls.every((c) => c.eqs.user_id === USER)).toBe(true);
  });

  it("answers with the cleaned brief, compared with the one before it", async () => {
    vi.stubEnv("HOUSE_USER_ID", HOUSE);
    const { body } = await get();
    expect(body.brief).toMatchObject({ briefDate: "2026-10-11", generatedAt: "2026-10-11T03:00:00Z", headline: "Freight is tight", read: "Rates rose.", caveat: "c" });
    expect(body.brief.items[0]).toMatchObject({ symbol: "HSE", verb: "Buy", hook: "X", signals: ["One", "Two"], confirm: "a", kill: "b", status: "standing", run: 2, firstFlagged: "2026-10-10" });
    expect(body.brief.changes).toMatchObject({ since: "2026-10-10", newCount: 0, standingCount: 1, dropped: [], killed: [] });
  });

  it("keeps an account's own levels on its own brief", async () => {
    vi.stubEnv("HOUSE_USER_ID", HOUSE);
    plan = { plan: "pro", source: "trial" };
    expect((await get()).body.brief.items[0]).toMatchObject({ entry: "10", stop: "9", size: "2%" });
  });

  it("skips a brief with nothing usable in it for the one before", async () => {
    ownBriefs = [brief(USER, "2026-10-12", [{ name: "Cut", ticker: "CUT" }]), brief(USER, "2026-10-11", [stored("Own Co", "OWN")])];
    expect((await get()).body.brief.briefDate).toBe("2026-10-11");
  });

  it("falls back to scout_picks for an account with no stored briefs", async () => {
    ownBriefs = [];
    const { body } = await get();
    expect(body.brief).toMatchObject({ id: null, briefDate: "2026-10-11", changes: null });
    expect(body.brief.items[0]).toMatchObject({ name: "Picks Co", symbol: "PCK", horizon: "3–6 months", status: "new" });
  });
});
