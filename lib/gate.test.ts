// The metering gate every paid route goes through: what it counts, what it
// gives back, and what it does when the database can't answer.
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const released = vi.hoisted(() => [] as unknown[]);
vi.mock("./supabase/admin", () => ({ createAdminClient: () => ({ rpc: async (fn: string, args: { p_feature: string }) => { released.push([fn, args.p_feature]); return { error: null }; } }) }));
import { gate } from "./entitlements";
import { withinQuota } from "./quota";

const DAY = 86_400_000;
const USER = { id: "u", email: "a@b.c" };
type Reply = { data: unknown; error: { code: string; message?: string } | null };
const failing = (code: string): Reply => ({ data: null, error: { code, message: code } });

/** A database that counts, unless told to answer something else. */
function db(over: Partial<Record<string, Reply | (() => never)>> = {}, daysOld = 100) {
  const used = new Map<string, number>();
  const sb = {
    rpc: async (fn: string, a: { p_feature?: string; p_limit?: number } = {}): Promise<Reply> => {
      const o = over[fn];
      if (typeof o === "function") return o();
      if (o) return o;
      if (fn === "my_plan_state") return { data: { subscription: null, created_at: new Date(Date.now() - daysOld * DAY).toISOString(), usage: Object.fromEntries(used) }, error: null };
      const k = a.p_feature!, n = used.get(k) ?? 0;
      if (n >= a.p_limit!) return { data: -1, error: null };
      used.set(k, n + 1);
      return { data: a.p_limit! - n - 1, error: null };
    },
  };
  return { sb: sb as unknown as SupabaseClient, used };
}
const status = async (sb: SupabaseClient, route: "analyze" | "brief" = "analyze") => {
  const g = await gate(sb, USER, route);
  return g.ok ? 200 : g.response.status;
};

beforeEach(() => { released.length = 0; process.env.SUPABASE_SERVICE_ROLE_KEY = "k"; });

describe("gate", () => {
  it("lets a free account through three reports, then asks for a plan", async () => {
    const { sb } = db();
    expect([await status(sb), await status(sb), await status(sb), await status(sb)]).toEqual([200, 200, 200, 402]);
  });

  it("signs out an account that no longer exists instead of letting it through unmetered", async () => {
    // 23503: the counter's row points at a user who isn't there.
    const { sb } = db({ consume_feature: failing("23503"), bump_ai_usage: failing("23503") });
    await withinQuota(sb);
    const g = await gate(sb, USER, "analyze");
    expect(g.ok).toBe(false);
    if (!g.ok) {
      expect(g.response.status).toBe(401);
      expect(await g.response.json()).toMatchObject({ code: "unauthenticated" });
    }
  });

  it.each(["PGRST202", "42883", "42P01"])("stays open while the counter hasn't been created yet (%s)", async (code) => {
    expect(await status(db({ consume_feature: failing(code), my_plan_state: failing(code) }).sb, "brief")).toBe(200);
  });

  it("asks to try again when the count can't be read, rather than spending uncounted", async () => {
    expect(await status(db({ consume_feature: failing("57014") }).sb)).toBe(503);
    expect(await status(db({ consume_feature: () => { throw new Error("fetch failed"); } }).sb)).toBe(503);
  });

  it("still counts when only the plan can't be read", async () => {
    const { sb, used } = db({ my_plan_state: failing("57014") });
    expect(await status(sb, "brief")).toBe(200);
    expect([...used.keys()]).toEqual(["sweep"]);
  });

  it("counts a trial apart from the free allowance of the same month", async () => {
    const trial = db({}, 1);
    const g = await gate(trial.sb, USER, "analyze");
    expect([...trial.used.keys()]).toEqual(["trial:analysis"]);
    if (g.ok) await g.refund();
    expect(released).toEqual([["release_feature", "trial:analysis"]]);
  });
});

describe("giving a unit back", () => {
  const open = async (sb: SupabaseClient) => {
    const g = await gate(sb, USER, "chat");
    if (!g.ok) throw new Error("closed");
    return g;
  };

  it("always does for a failure on our side", async () => {
    const { sb } = db();
    for (let i = 0; i < 4; i++) await (await open(sb)).refund();
    expect(released).toHaveLength(4);
  });

  it("does twice a day for an answer nobody could use, across every tool", async () => {
    const { sb } = db();
    for (let i = 0; i < 4; i++) await (await open(sb)).refundUnusable("Once upon a time");
    expect(released).toHaveLength(2);
  });

  it("always does for an empty reply", async () => {
    const { sb } = db();
    for (let i = 0; i < 4; i++) await (await open(sb)).refundUnusable("  \n");
    expect(released).toHaveLength(4);
  });
});
