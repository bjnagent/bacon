import { afterEach, describe, it, expect, vi } from "vitest";
import { FEATURE_LABEL, METER_LABEL, PLANS, type Feature, type Meter } from "@/lib/plans";
import { compareRows, headline, sharedFeatures, suggestedPlan } from "./compare";

const site = vi.hoisted(() => ({ APP_STORE_URL: "" }));
vi.mock("@/components/marketing/site", () => site);
afterEach(() => { site.APP_STORE_URL = ""; });

describe("suggestedPlan", () => {
  it("marks what was asked for, or Pro", () => {
    expect(suggestedPlan({}, "free")).toBe("pro");
    expect(suggestedPlan({ suggested: "desk" }, "free")).toBe("desk");
  });
  it("never marks the plan they pay for, or a step down", () => {
    expect(suggestedPlan({}, "pro")).toBe("desk");
    expect(suggestedPlan({ suggested: "pro" }, "pro")).toBe("desk");
    expect(suggestedPlan({}, "desk")).toBeNull();
  });
});

describe("headline", () => {
  it("states the reason first, then what would change it", () => {
    expect(headline({ reason: "limit", meter: "analysis", limit: 3, suggested: "pro", resetsAt: "2027-01-01T12:00:00Z" }, "free", "en-US")).toEqual({
      title: "You've used this month's 3 full reports",
      body: `You get more on Jan 1. Pro gives you ${PLANS.pro.limits.analysis} a month.`,
    });
    expect(headline({ reason: "feature", feature: "redteam", suggested: "desk" }, "pro").title).toBe("Red team is part of Desk");
    expect(headline({ reason: "limit", error: "You're tracking 5 of 5 names on Free." }, "free").title).toBe("You're tracking 5 of 5 names on Free.");
  });
  it("counts one of something in the singular and copes without a reset date", () => {
    expect(headline({ reason: "limit", meter: "update", limit: 1 }, "free")).toMatchObject({ title: "You've used this month's 1 refresh", body: expect.stringMatching(/^You get more next month\./) });
  });
  it("offers the top plan nothing it can't have", () => {
    const h = headline({ reason: "limit", meter: "deep", limit: 50, resetsAt: "2027-01-01T12:00:00Z" }, "desk", "en-US");
    expect(h).toEqual({ title: "You've used this month's pressure tests", body: "You get more on Jan 1." });
  });
  it("uses no em dashes", () => {
    const all = [
      ...(Object.keys(METER_LABEL) as Meter[]).map((meter) => headline({ reason: "limit", meter, limit: 2 }, "free")),
      ...(Object.keys(FEATURE_LABEL) as Feature[]).map((feature) => headline({ reason: "feature", feature }, "free")),
      headline({}, "free"),
    ];
    for (const h of all) expect(h.title + h.body).not.toMatch(/—/);
  });
});

describe("compareRows", () => {
  it("reads every allowance from the catalog", () => {
    const rows = compareRows({});
    for (const m of Object.keys(METER_LABEL) as Meter[]) {
      expect(rows.find((r) => r.key === m)!.cells).toEqual({ pro: PLANS.pro.limits[m], desk: PLANS.desk.limits[m] });
    }
    expect(rows.find((r) => r.key === "names")!.cells).toEqual({ pro: PLANS.pro.watchlistMax, desk: PLANS.desk.watchlistMax });
  });
  it("puts what they came for on top, once", () => {
    const limit = compareRows({ reason: "limit", meter: "chat" });
    expect(limit[0].key).toBe("chat");
    expect(limit).toHaveLength(compareRows({}).length);
    expect(compareRows({ reason: "feature", feature: "redteam" })[0]).toMatchObject({ key: "redteam", cells: { pro: false, desk: true } });
    const shared = compareRows({ reason: "feature", feature: "kill_watch" });
    expect(shared[0]).toMatchObject({ key: "kill_watch", cells: { pro: true, desk: true } });
    expect(sharedFeatures({ reason: "feature", feature: "kill_watch" }).map((f) => f.key)).not.toContain("kill_watch");
  });
  const seen = () => [...compareRows({}).map((r) => r.key), ...sharedFeatures({}).map((f) => f.key)];
  it("shows every paid feature a member gets exactly once, in the table or the shared list", () => {
    const left = ["house_brief", "email_brief", "push_alerts"];
    for (const f of PLANS.desk.features) expect(seen().filter((k) => k === f)).toHaveLength(left.includes(f) ? 0 : 1);
  });
  it("lists push alerts only once there is an app to get them in", () => {
    expect(seen()).not.toContain("push_alerts");
    site.APP_STORE_URL = "https://apps.apple.com/app/x";
    expect(seen()).toContain("push_alerts");
  });
  it("never offers an alert on a price, which Bacon doesn't have", () => {
    for (const feature of Object.keys(FEATURE_LABEL) as Feature[]) expect(headline({ reason: "feature", feature }, "free").body).not.toMatch(/price you set/);
  });
});
