import { describe, it, expect } from "vitest";
import { dayLabel, addSessions, barsAhead, closeLabel, isEarlyClose, isTradingDay, lastFinishedBar, localDate, marketClock, nyseHolidays, sessionOnOrBefore } from "./marketClock";

/** A wall-clock time in New York, winter (EST, −5) or summer (EDT, −4). */
const est = (s: string) => new Date(`${s}:00-05:00`);
const edt = (s: string) => new Date(`${s}:00-04:00`);

describe("nyseHolidays", () => {
  // The exchange's published calendars. Computed by rule, so checked against the list.
  const PUBLISHED: Record<number, string[]> = {
    2025: ["2025-01-01", "2025-01-20", "2025-02-17", "2025-04-18", "2025-05-26", "2025-06-19", "2025-07-04", "2025-09-01", "2025-11-27", "2025-12-25"],
    2026: ["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25"],
    2027: ["2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"],
    // 1 January 2028 is a Saturday: the market is NOT closed the Friday before.
    2028: ["2028-01-17", "2028-02-21", "2028-04-14", "2028-05-29", "2028-06-19", "2028-07-04", "2028-09-04", "2028-11-23", "2028-12-25"],
    2029: ["2029-01-01", "2029-01-15", "2029-02-19", "2029-03-30", "2029-05-28", "2029-06-19", "2029-07-04", "2029-09-03", "2029-11-22", "2029-12-25"],
    2030: ["2030-01-01", "2030-01-21", "2030-02-18", "2030-04-19", "2030-05-27", "2030-06-19", "2030-07-04", "2030-09-02", "2030-11-28", "2030-12-25"],
  };
  for (const [year, dates] of Object.entries(PUBLISHED)) {
    it(`matches the published calendar for ${year}`, () => {
      expect([...nyseHolidays(Number(year))].sort()).toEqual(dates);
    });
  }
  it("trades on the last day of 2027, because New Year's 2028 falls on a Saturday", () => {
    expect(isTradingDay("2027-12-31")).toBe(true);
  });
  it("knows Juneteenth only from 2022", () => {
    expect(isTradingDay("2020-06-19")).toBe(true);
    expect(isTradingDay("2023-06-19")).toBe(false);
  });
});

describe("half days", () => {
  it("matches the exchange's published early closes", () => {
    const days = (year: number) => Array.from({ length: 366 }, (_, i) => new Date(Date.UTC(year, 0, 1 + i)).toISOString().slice(0, 10)).filter((d) => d.startsWith(String(year)) && isEarlyClose(d));
    expect(days(2025)).toEqual(["2025-07-03", "2025-11-28", "2025-12-24"]);
    expect(days(2026)).toEqual(["2026-11-27", "2026-12-24"]);   // July 3 is the holiday itself
    expect(days(2027)).toEqual(["2027-11-26"]);
    expect(days(2028)).toEqual(["2028-07-03", "2028-11-24"]);
  });
  it("ends the session at 1pm, not 4pm", () => {
    expect(marketClock(est("2026-12-24T12:59"))).toMatchObject({ isOpen: true, lastSession: "2026-12-23" });
    expect(marketClock(est("2026-12-24T13:00"))).toMatchObject({ isOpen: false, lastSession: "2026-12-24", closeLabel: "Today’s close" });
    expect(marketClock(est("2026-12-23T13:00"))).toMatchObject({ isOpen: true, lastSession: "2026-12-22" });
    expect(lastFinishedBar("AAPL", est("2026-12-24T13:10"))).toBe("2026-12-23");
    expect(lastFinishedBar("AAPL", est("2026-12-24T13:20"))).toBe("2026-12-24");
  });
});

describe("sessions", () => {
  it("steps back over a weekend and a holiday together", () => {
    expect(sessionOnOrBefore("2026-04-05")).toBe("2026-04-02");   // Easter Sunday → Thursday
    expect(sessionOnOrBefore("2026-12-22")).toBe("2026-12-22");
  });
  it("counts forward in trading days", () => {
    expect(addSessions("2026-12-24", 1)).toBe("2026-12-28");
    expect(addSessions("2026-12-21", 21)).toBe("2027-01-22");
  });
});

describe("closeLabel", () => {
  it("reads the way a person would say it", () => {
    expect(closeLabel("2026-12-22", "2026-12-22")).toBe("Today’s close");
    expect(closeLabel("2026-12-21", "2026-12-22")).toBe("Yesterday’s close");
    expect(closeLabel("2026-12-18", "2026-12-21")).toBe("Friday’s close");
    expect(closeLabel("2026-12-16", "2026-12-22")).toBe("Wednesday’s close");
    // A week ago "Tuesday's close" would mean the wrong Tuesday.
    expect(closeLabel("2026-12-15", "2026-12-22")).toBe("Dec 15 close");
  });
});

describe("marketClock", () => {
  it.each([
    ["Monday 8am", est("2026-12-21T08:00"), { today: "2026-12-21", lastSession: "2026-12-18", isOpen: false, closeLabel: "Friday’s close" }],
    ["Tuesday 6pm", est("2026-12-22T18:00"), { today: "2026-12-22", lastSession: "2026-12-22", isOpen: false, closeLabel: "Today’s close" }],
    ["Tuesday 8am", est("2026-12-22T08:00"), { today: "2026-12-22", lastSession: "2026-12-21", isOpen: false, closeLabel: "Yesterday’s close" }],
    ["mid-session", est("2026-12-22T11:00"), { today: "2026-12-22", lastSession: "2026-12-21", isOpen: true, closeLabel: "Yesterday’s close" }],
    ["the opening bell", est("2026-12-22T09:30"), { today: "2026-12-22", lastSession: "2026-12-21", isOpen: true, closeLabel: "Yesterday’s close" }],
    ["the closing bell", est("2026-12-22T16:00"), { today: "2026-12-22", lastSession: "2026-12-22", isOpen: false, closeLabel: "Today’s close" }],
    ["Sunday noon", est("2026-12-20T12:00"), { today: "2026-12-20", lastSession: "2026-12-18", isOpen: false, closeLabel: "Friday’s close" }],
    ["Christmas Day, 11am", est("2026-12-25T11:00"), { today: "2026-12-25", lastSession: "2026-12-24", isOpen: false, closeLabel: "Yesterday’s close" }],
    ["summer time, mid-session", edt("2026-07-15T10:00"), { today: "2026-07-15", lastSession: "2026-07-14", isOpen: true, closeLabel: "Yesterday’s close" }],
  ])("%s", (_name, now, want) => { expect(marketClock(now)).toEqual(want); });

  it("uses New York's date, not UTC's", () => {
    // 9pm in New York is already tomorrow in UTC.
    expect(marketClock(new Date("2026-12-23T02:00:00Z"))).toMatchObject({ today: "2026-12-22", lastSession: "2026-12-22" });
  });
});

describe("lastFinishedBar", () => {
  it("waits for a listed name's close to settle", () => {
    expect(lastFinishedBar("NVDA", est("2026-12-22T15:59"))).toBe("2026-12-21");
    expect(lastFinishedBar("NVDA", est("2026-12-22T16:10"))).toBe("2026-12-21");
    expect(lastFinishedBar("NVDA", est("2026-12-22T16:25"))).toBe("2026-12-22");
    expect(lastFinishedBar("^GSPC", est("2026-12-26T12:00"))).toBe("2026-12-24");
  });
  it("rolls FX and futures at 5pm New York, holidays included", () => {
    expect(lastFinishedBar("JPY=X", est("2026-12-22T16:30"))).toBe("2026-12-21");
    expect(lastFinishedBar("HG=F", est("2026-12-22T17:30"))).toBe("2026-12-22");
    expect(lastFinishedBar("GC=F", est("2026-12-20T12:00"))).toBe("2026-12-18");
  });
  it("closes a coin's day at midnight UTC, weekends too", () => {
    expect(lastFinishedBar("BTC-USD", new Date("2026-12-20T00:05:00Z"))).toBe("2026-12-19");
  });
  it("uses a foreign exchange's own clock", () => {
    expect(lastFinishedBar("7203.T", new Date("2026-12-22T07:00:00Z"))).toBe("2026-12-22");   // 4pm in Tokyo
    expect(lastFinishedBar("AZN.L", new Date("2026-12-22T12:00:00Z"))).toBe("2026-12-21");
  });
});

describe("barsAhead and localDate", () => {
  it("counts in the instrument's own trading days", () => {
    expect(barsAhead("NVDA", "2026-12-24", 1)).toBe("2026-12-28");
    expect(barsAhead("JPY=X", "2026-12-24", 1)).toBe("2026-12-25");   // FX trades on Christmas Day
    expect(barsAhead("BTC-USD", "2026-12-24", 3)).toBe("2026-12-27");
  });
  it("dates a bar where the exchange is", () => {
    // London's Monday FX bar opens at 23:00 UTC on Sunday in summer.
    expect(localDate(new Date("2026-07-12T23:00:00Z"), "Europe/London")).toBe("2026-07-13");
  });
});

describe("dayLabel", () => {
  it("spells out the calendar day it was given", () => {
    expect(dayLabel("2026-12-22")).toBe("Tuesday, December 22");
    expect(dayLabel("2027-01-01")).toBe("Friday, January 1");
  });
});
