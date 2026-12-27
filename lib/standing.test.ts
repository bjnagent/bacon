import { describe, it, expect } from "vitest";
import type { BriefRow } from "./briefView";
import type { DailySeries } from "./market";
import { standingFrom } from "./standing";

const item = (name: string, ticker: string, action = "Buy — a reason") => ({ name, ticker, cls: "Equity / Stock", horizon: "4-8 weeks", thesis: `${name} should rise.`, signals: "A signal, Dec 14", action, target: "est. +10%", checks: "Confirm: more of it · Kill: less of it" });
const brief = (date: string, ...items: ReturnType<typeof item>[]): BriefRow => ({ id: date, brief_date: date, created_at: `${date}T13:00:00Z`, intro: "A plain day.", caveat: "One headline could undo this.", items, kill_alert: null });
const fro: DailySeries = { ticker: "FRO", bars: [{ date: "2026-12-21", close: 22 }, { date: "2026-12-18", close: 21 }, { date: "2026-12-16", close: 20 }] };
const prices = (s: string) => (s === "FRO" ? fro : null);

describe("standingFrom", () => {
  const rows = [brief("2026-12-21", item("Frontline", "FRO"), item("EQT", "EQT")), brief("2026-12-18", item("Frontline", "FRO")), brief("2026-12-16", item("Frontline", "FRO"), item("Cameco", "CCJ"))];

  it("lists the last brief's ideas with their first day, run, kill and move since", () => {
    expect(standingFrom(rows, "2026-12-22", prices)).toMatchObject([
      { name: "Frontline", ticker: "FRO", verb: "Buy", firstFlagged: "2026-12-16", run: 3, kill: "less of it", asOf: "2026-12-21" },
      { name: "EQT", firstFlagged: "2026-12-21", run: 1, since: null, asOf: null },
    ]);
    expect(standingFrom(rows, "2026-12-22", prices)[0].since).toBeCloseTo(10, 9);
  });
  it("builds on yesterday's brief, not on one already written today", () => {
    expect(standingFrom([brief("2026-12-22", item("NVDA", "NVDA")), ...rows], "2026-12-22", prices).map((o) => o.ticker)).toEqual(["FRO", "EQT"]);
  });
  it("claims no move for an idea first flagged on the latest close", () => {
    expect(standingFrom([brief("2026-12-21", item("Frontline", "FRO"))], "2026-12-22", prices)[0].since).toBeNull();
  });
  it("says which idea the reader has been told is wrong, and why", () => {
    const [latest, ...older] = [brief("2026-12-21", { ...item("Copper", "HG"), cls: "Commodity" }, item("EQT", "EQT")), ...rows.slice(1)];
    latest.kill_alert = { at: "2026-12-21T22:00:00Z", note: "Checked.", items: [{ ticker: "HG", name: "Copper", why: "Stocks rebuilt: Reuters, Dec 21." }] };
    expect(standingFrom([latest, ...older], "2026-12-22", prices).map((o) => o.broken)).toEqual([{ date: "2026-12-21", why: "Stocks rebuilt: Reuters, Dec 21." }, null]);
    // jsonb: checked, not trusted.
    for (const odd of [{}, { items: "x" }, { items: [null, { ticker: 4 }] }, "x"]) expect(standingFrom([{ ...latest, kill_alert: odd }], "2026-12-22", prices)[0].broken).toBeNull();
  });
  it("lets ideas lapse when there has been no brief for a fortnight", () => expect(standingFrom(rows, "2027-01-10", prices)).toEqual([]));
  it("is empty for a first brief", () => expect(standingFrom([], "2026-12-22", prices)).toEqual([]));
});
