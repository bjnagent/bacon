import { describe, it, expect, vi, afterEach } from "vitest";
import { briefToDailyRow, buildSignalBundle, readBriefOutput, type SignalBundle } from "./brief";
import type { Forecast } from "./forecast";
import type { Level } from "./levels";

afterEach(() => vi.restoreAllMocks());

const bundle = (over: Partial<SignalBundle> = {}): string =>
  buildSignalBundle({ movers: [], headlines: [], macro: [], themes: [], tracked: [], ...over });

const fc = (over: Partial<Forecast> = {}): Forecast => ({
  symbol: "NVDA", horizonDays: 21, base: 100, baseDate: "2026-01-01",
  expected: 105, lo: 90, hi: 120, driftAnnualPct: 12.3, volAnnualPct: 41.7, method: "drift", ...over,
});

describe("buildSignalBundle — mechanical price bands", () => {
  it("omits the section entirely when there is nothing to say", () => {
    expect(bundle()).not.toMatch(/MECHANICAL PRICE BANDS/);
    expect(bundle({ forecasts: [] })).not.toMatch(/MECHANICAL PRICE BANDS/);
  });

  it("renders the base, the central case, the band and the inputs behind it", () => {
    const out = bundle({ forecasts: [fc()] });
    expect(out).toMatch(/NVDA: \$100\.00 on 2026-01-01 → 21-session central \$105\.00 \(\+5\.0%\)/);
    expect(out).toMatch(/80% band \$90\.00–\$120\.00/);
    expect(out).toMatch(/drift \+12\.3%\/yr, vol 42%\/yr/);
  });

  // The framing is the safety property. A drift band is what the price does if
  // NOTHING happens; read as a view it is a fabricated forecast with a number
  // attached, which is precisely what this codebase refuses to emit.
  it("labels the band as a mechanical yardstick, not a view", () => {
    const out = bundle({ forecasts: [fc()] });
    expect(out).toMatch(/NOT a view and NOT a recommendation/);
    expect(out).toMatch(/if your target sits INSIDE the band you are forecasting nothing/i);
  });

  // One fixed precision is wrong at one end or the other: bacon covers BTC and
  // sub-dollar names in the same feed, and rounding a $0.42 name to "$0" is the
  // same class of silent corruption as a truncated ticker.
  it("scales precision to the price so no magnitude renders as zero", () => {
    const small = bundle({ forecasts: [fc({ symbol: "PENNY", base: 0.42, expected: 0.45, lo: 0.30, hi: 0.61 })] });
    expect(small).toMatch(/\$0\.420 on/);
    expect(small).not.toMatch(/\$0 on/);
    const large = bundle({ forecasts: [fc({ symbol: "BTC-USD", base: 91234.5, expected: 93000, lo: 71000, hi: 118000 })] });
    expect(large).toMatch(/\$91235 on/);
  });

  it("carries the graded track record through verbatim", () => {
    expect(bundle({ forecastRecord: "FORECAST TRACK RECORD: drift is 12% worse than no change." }))
      .toMatch(/drift is 12% worse than no change\./);
  });
});

describe("house audience", () => {
  const base = { movers: [], headlines: [], macro: [], themes: ["AI infrastructure"], tracked: ["NVDA"] };
  it("tells the model the shared house brief has no personal reader", () => {
    expect(buildSignalBundle({ ...base, audience: "house" })).toMatch(/AUDIENCE: this brief is published to EVERY free member/);
    expect(buildSignalBundle({ ...base, audience: "personal" })).not.toMatch(/AUDIENCE/);
    expect(buildSignalBundle(base)).not.toMatch(/AUDIENCE/);
  });
});

// New York mornings and evenings, as UTC instants (EST).
const TUE_MORNING = new Date("2026-12-22T13:00:00Z"), TUE_MIDDAY = new Date("2026-12-22T17:00:00Z"), TUE_EVENING = new Date("2026-12-22T23:00:00Z");
const SUNDAY = new Date("2026-12-20T13:00:00Z"), CHRISTMAS = new Date("2026-12-25T13:00:00Z");

describe("the calendar", () => {
  const calendar = (now: Date) => bundle({ now }).split("\n\n")[0];
  it("comes first and says what day it is and what the last session was", () => {
    expect(calendar(TUE_MORNING)).toBe('CALENDAR\n- Today: Tuesday, December 22, 2026 (New York)\n- Today is a trading day. The session has not started: US markets open at 9:30 am New York time and close at 4 pm. The latest prices are from the last completed session.\n- Last completed session: Monday, December 21, 2026');
  });
  // Briefs ran on weekends as if the market were open.
  it("says markets are closed on a weekend and on a holiday", () => {
    expect(calendar(SUNDAY)).toMatch(/CLOSED today \(weekend\)[\s\S]*Last completed session: Friday, December 18/);
    expect(calendar(CHRISTMAS)).toMatch(/CLOSED today \(exchange holiday\)[\s\S]*Last completed session: Thursday, December 24/);
  });
  // Told that nothing had moved yet, three briefs of three said "US markets are closed today" on Dec 24, a half day.
  it("never mentions closing down before the open, and says when the day is a short one", () => {
    const eve = calendar(new Date("2026-12-24T13:00:00Z"));
    expect(eve).toContain("Today is a trading day");
    expect(eve).toContain("close early, at 1 pm");
    expect(eve).not.toMatch(/closed|nothing has moved/i);
    expect(eve).toContain("Last completed session: Wednesday, December 23");
    expect(calendar(new Date("2026-12-24T16:00:00Z"))).toMatch(/OPEN right now, until 1 pm/);
    expect(calendar(new Date("2026-12-24T19:00:00Z"))).toMatch(/closed for the day[\s\S]*Thursday, December 24/);
  });
  it("tells an unfinished session from a finished one", () => {
    expect(calendar(TUE_MIDDAY)).toMatch(/OPEN right now[\s\S]*dated Dec 22 is part-way[\s\S]*Monday, December 21/);
    expect(calendar(TUE_EVENING)).toMatch(/closed for the day[\s\S]*Tuesday, December 22/);
  });
});

describe("dates on every figure", () => {
  const copperMonthly = { key: "copper", label: "Copper", value: "13,109", unit: " $/mt", changePct: "-9.65%", asOf: "2026-11-01", kind: "commodity" as const };
  const brent = { key: "brent", label: "Brent crude", value: "66.00", unit: " $/bbl", changePct: "+1.20%", asOf: "2026-12-14", kind: "commodity" as const };
  const hg: Level = { group: "commodity", label: "Copper", symbol: "HG=F", value: "$5.1020", asOf: "2026-12-21", session: "\u22120.4%", month: "+3.1%" };

  it("gives a level its date, its one-session move and its month", () => {
    const out = bundle({ levels: [hg] });
    expect(out).toContain("- Copper (HG=F): $5.1020 at the Dec 21 close, down 0.4% on that session, up 3.1% over the past month");
  });
  // "+0.3%" beside a headline about a three-week low became "gold slipped".
  it("says which way a level moved in words", () => {
    const out = bundle({ levels: [
      { ...hg, label: "Gold", symbol: "GC=F", value: "$3,619", asOf: "2026-12-23", session: "+0.3%", month: "0.0%" },
      { ...hg, group: "market", label: "10-year Treasury yield", symbol: "^TNX", value: "5.03%", asOf: "2026-12-23", session: "+0.02 points", month: null },
    ] });
    expect(out).toContain("- Gold (GC=F): $3,619 at the Dec 23 close, up 0.3% on that session, unchanged over the past month");
    expect(out).toContain("5.03% at the Dec 23 close, up 0.02 points on that session\n");
  });
  it("never shows two coppers: FRED stands in only when the daily closes are missing", () => {
    expect(bundle({ levels: [hg], commodities: [copperMonthly, brent] })).not.toContain("FRED");
    const out = bundle({ commodities: [copperMonthly, brent] });
    expect(out).toContain("NOT today's levels");
    expect(out).toContain("Copper: 13,109 $/mt, MONTHLY AVERAGE for November 2026 (-9.65% from the month before; this is not a one-day move)");
    expect(out).toContain("Brent crude: 66.00 $/bbl on Dec 14 (+1.20% from the reading before it)");
  });
  it("dates macro readings, and marks the monthly ones", () => {
    const out = bundle({ macro: [
      { key: "cpi", label: "CPI YoY", value: 2.9, unit: "%", asOf: "2026-11-01", change: null },
      { key: "dgs10", label: "10Y Treasury", value: 4.21, unit: "%", asOf: "2026-12-18", change: -0.03 },
    ] as unknown as SignalBundle["macro"] });
    expect(out).toContain("- CPI YoY: 2.9% for November 2026 (monthly figure)");
    expect(out).toContain("- 10Y Treasury: 4.21% on Dec 18 (-0.03 from the reading before it)");
  });
  it("names the session movers belong to, and admits when it doesn't know", () => {
    const nwfl = { ticker: "NWFL", name: "Norwood Financial", price: "31.20", changePct: "+8.10%", volume: "640000" };
    expect(bundle({ movers: [{ ...nwfl, asOf: "2026-12-18" }] })).toMatch(/GAINERS \(session of Dec 18;.*\n- NWFL \(Norwood Financial\): \+8\.10% to \$31\.20/);
    // A bundle cached before movers were dated.
    expect(bundle({ movers: [nwfl] })).toMatch(/GAINERS \(latest session; the provider gave no date/);
  });
  it("prices a pair without a dollar sign", () => {
    expect(bundle({ forecasts: [fc({ symbol: "JPY=X", base: 155.2, expected: 156, lo: 150, hi: 161 })] })).toMatch(/- Dollar\/yen: 155\.20 on/);
  });
});

describe("standing ideas", () => {
  it("tells the desk what the reader already has, since when, and how it has done", () => {
    const out = bundle({ standing: [
      { name: "Frontline", ticker: "FRO", verb: "Accumulate", firstFlagged: "2026-12-15", run: 5, kill: "Rates fall below $40,000 a day", since: 4.23, asOf: "2026-12-21" },
      { name: "Gold", ticker: "GC=F", verb: "Watch", firstFlagged: "2026-12-21", run: 1, kill: "", since: null, asOf: null },
      { name: "Cameco", ticker: "CCJ", verb: "Buy", firstFlagged: "2026-12-21", run: 1, kill: "A restart is pulled forward", since: null, asOf: null, broken: { date: "2026-12-21", why: "The restart moved to March: Reuters." } },
      { name: "Nike", ticker: "NKE", verb: "Buy", firstFlagged: "2026-12-10", run: 0, kill: "Guidance is cut", since: null, asOf: null, broken: { date: "2026-12-20", why: "It was: Reuters." } },
    ] });
    expect(out).toContain("- Nike (NKE): Buy, last in your briefs on Dec 10. Kill: Guidance is cut. THE READER WAS TOLD ON Dec 20 THAT THIS HAPPENED");
    expect(out).toContain("- Cameco (CCJ): Buy, in your briefs since Dec 21 (1 in a row). Kill: A restart is pulled forward. THE READER WAS TOLD ON Dec 21 THAT THIS HAPPENED, so leave the idea out, or say what happened and why it still holds: The restart moved to March: Reuters.");
    expect(out).toContain("- Frontline (FRO): Accumulate, in your briefs since Dec 15 (5 in a row); price up 4.2% since then, to the Dec 21 close. Kill: Rates fall below $40,000 a day");
    expect(out).toContain("LAST BRIEF (ideas the reader has already seen");
    expect(out).not.toMatch(/standing/i);
    expect(out).toContain("- Gold (GC=F): Watch, in your briefs since Dec 21 (1 in a row)\n");
  });
  it("is absent when nothing stands", () => expect(bundle({ standing: [] })).not.toContain("LAST BRIEF"));
});

describe("readBriefOutput", () => {
  const item = (name: string, rest = "") => `@@OPP@@\nname: ${name}\nticker: FRO\nclass: Equity\nhorizon: 4-8 weeks\nthesis: Tanker rates are rising.\nsignals: Rates up 12%, Baltic Exchange, Dec 18\naction: Buy — rates are rising\ntarget: est. +10%\nconfirm: Another weekly rise\nkill: ${rest || "Rates fall below $40,000"}\n`;
  it("logs an output that ran out of room, and drops the idea it cut off", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const b = readBriefOutput(`===HEADLINE===\nFreight is tight.\n===READ===\nRates rose.\n${item("Frontline")}@@OPP@@\nname: EQT\nticker: EQT\nthesis: Gas stor`);
    expect(b.items.map((o) => o.name)).toEqual(["Frontline"]);
    expect(warn).toHaveBeenCalledOnce();
  });
  it("stays quiet about a complete one", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const b = readBriefOutput(`===HEADLINE===\nFreight is tight.\n===READ===\nRates rose.\n${item("Frontline")}===CAVEAT===\nA ceasefire would undo it.`);
    expect(b.items).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
    // Re-run in the afternoon, the row is upserted: it must say when it was really written.
    expect(briefToDailyRow("u", b)).toMatchObject({ user_id: "u", intro: "Freight is tight.\nRates rose.", created_at: expect.any(String) });
  });
});
