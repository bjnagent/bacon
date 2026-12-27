import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPlanState, resolvePlan } from "./entitlements";

const NOW = new Date("2026-10-11T12:00:00Z");
const day = 24 * 3600 * 1000;

describe("resolvePlan", () => {
  const prev = process.env.ADMIN_EMAILS;
  beforeEach(() => { process.env.ADMIN_EMAILS = "ops@bacon.test"; });
  afterEach(() => { process.env.ADMIN_EMAILS = prev; });

  it("gives the operator the top plan, unmetered", () => {
    const s = resolvePlan({ email: "OPS@bacon.test", subscription: null, createdAt: null, now: NOW });
    expect(s).toMatchObject({ plan: "desk", source: "operator" });
  });

  it("honours a live subscription", () => {
    const s = resolvePlan({
      email: "a@b.c", now: NOW, createdAt: "2026-01-01T00:00:00Z",
      subscription: { plan: "pro", status: "active", provider: "stripe", current_period_end: new Date(NOW.getTime() + 10 * day).toISOString(), billing_interval: "month" },
    });
    expect(s).toMatchObject({ plan: "pro", source: "subscription", provider: "stripe", interval: "month" });
  });

  it("keeps access through the grace window after a period ends, then lapses", () => {
    const sub = (endOffset: number) => ({ plan: "desk", status: "active", current_period_end: new Date(NOW.getTime() + endOffset).toISOString() });
    expect(resolvePlan({ email: null, now: NOW, createdAt: null, subscription: sub(-2 * day) }).plan).toBe("desk");
    expect(resolvePlan({ email: null, now: NOW, createdAt: null, subscription: sub(-4 * day) }).plan).toBe("free");
  });

  it("drops a canceled subscription to free", () => {
    const s = resolvePlan({ email: null, now: NOW, createdAt: "2026-01-01T00:00:00Z", subscription: { plan: "pro", status: "canceled", current_period_end: null } });
    expect(s.plan).toBe("free");
  });

  it("runs new accounts on a Pro reverse trial for a week", () => {
    const fresh = resolvePlan({ email: null, now: NOW, subscription: null, createdAt: new Date(NOW.getTime() - 2 * day).toISOString() });
    expect(fresh).toMatchObject({ plan: "pro", source: "trial", status: "trialing" });
    expect(new Date(fresh.trialEndsAt!).getTime()).toBe(NOW.getTime() + 5 * day);
    const old = resolvePlan({ email: null, now: NOW, subscription: null, createdAt: new Date(NOW.getTime() - 8 * day).toISOString() });
    expect(old).toMatchObject({ plan: "free", source: "free" });
  });

  it("shows a trial its own counts, and a free month untouched by them", () => {
    const usage = { "trial:analysis": 5, analysis: 1 };
    const on = (days: number) => resolvePlan({ email: null, now: NOW, subscription: null, usage, createdAt: new Date(NOW.getTime() - days * day).toISOString() }).usage;
    expect(on(2)).toMatchObject({ analysis: 5, chat: 0 });
    expect(on(8).analysis).toBe(1);
  });

  it("prefers a paid subscription over the trial", () => {
    const s = resolvePlan({ email: null, now: NOW, createdAt: NOW.toISOString(), subscription: { plan: "desk", status: "trialing", current_period_end: null } });
    expect(s).toMatchObject({ plan: "desk", source: "subscription" });
  });
});

describe("getPlanState when the plan lookup fails", () => {
  const user = { id: "u1", email: "a@b.c" };
  const client = (code: string, rows: Record<string, unknown> | null) => ({
    rpc: async () => ({ data: null, error: { code } }),
    from: (table: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => (rows ? { data: rows[table] ?? null, error: null } : { data: null, error: { code: "57014" } }) }) }) }),
  }) as unknown as SupabaseClient;

  it("reads the member's own rows, so nobody moves up a plan for a minute", async () => {
    expect(await getPlanState(client("57014", { profiles: { created_at: "2026-01-01T00:00:00Z" } }), user)).toMatchObject({ plan: "free", source: "free" });
    expect(await getPlanState(client("57014", { subscriptions: { plan: "pro", status: "active", current_period_end: null } }), user)).toMatchObject({ plan: "pro", source: "subscription" });
  });
  it("stays open when nothing can be read, or before the plan tables exist", async () => {
    expect((await getPlanState(client("57014", null), user)).source).toBe("fallback");
    expect((await getPlanState(client("PGRST202", {}), user)).source).toBe("fallback");
  });
});
