// Where the US session stands, from the exchange calendar alone. Pure.
//
// Nothing in the product used to know whether the market was open, so a brief
// written on a Sunday said "today" about Friday's prices. Holidays are computed
// by the NYSE's own rules rather than listed, so this doesn't expire.

import type { MarketClock } from "./marketTypes";
import { yahooOnly } from "./instruments";

const DAY_MS = 86_400_000;
const OPEN_MIN = 9 * 60 + 30;
const CLOSE_MIN = 16 * 60;
const EARLY_CLOSE_MIN = 13 * 60;
/** Providers take a few minutes to publish the closing auction price. */
const SETTLE_MIN = 20;

const utc = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (ymd: string, n: number): string => iso(utc(ymd) + n * DAY_MS);
/** "Tuesday, December 22": a calendar day spelled out for a reader, whatever zone the server is in. */
export const dayLabel = (ymd: string): string =>
  new Date(utc(ymd)).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
/** 0 = Sunday. */
const weekday = (ymd: string) => new Date(utc(ymd)).getUTCDay();
const isWeekend = (ymd: string) => weekday(ymd) === 0 || weekday(ymd) === 6;
const ymd = (y: number, m: number, d: number) => iso(Date.UTC(y, m - 1, d));

/** The nth (1-based) given weekday of a month; n = -1 for the last. */
function nth(y: number, m: number, dow: number, n: number): string {
  if (n > 0) {
    const first = weekday(ymd(y, m, 1));
    return ymd(y, m, 1 + ((dow - first + 7) % 7) + (n - 1) * 7);
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = weekday(ymd(y, m, lastDay));
  return ymd(y, m, lastDay - ((last - dow + 7) % 7));
}

/** Easter Sunday (Gregorian), by the anonymous algorithm. Good Friday is two days before. */
function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return ymd(y, Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1);
}

/** A fixed-date holiday on a Sunday is observed Monday, on a Saturday the Friday before. */
function observed(date: string): string {
  const dow = weekday(date);
  return dow === 0 ? addDays(date, 1) : dow === 6 ? addDays(date, -1) : date;
}

const cache = new Map<number, Set<string>>();

/** Full-day NYSE closures in a calendar year. */
export function nyseHolidays(year: number): Set<string> {
  const hit = cache.get(year);
  if (hit) return hit;
  const out = new Set<string>([
    nth(year, 1, 1, 3),                 // Martin Luther King Jr. Day
    nth(year, 2, 1, 3),                 // Washington's Birthday
    addDays(easter(year), -2),          // Good Friday
    nth(year, 5, 1, -1),                // Memorial Day
    nth(year, 9, 1, 1),                 // Labor Day
    nth(year, 11, 4, 4),                // Thanksgiving
    observed(ymd(year, 7, 4)),
    observed(ymd(year, 12, 25)),
  ]);
  if (year >= 2022) out.add(observed(ymd(year, 6, 19)));   // Juneteenth, first observed in 2022
  // New Year's Day is the exception: on a Saturday it is NOT moved to Friday,
  // because that is the last session of the old year's books.
  const ny = ymd(year, 1, 1);
  if (weekday(ny) !== 6) out.add(observed(ny));
  cache.set(year, out);
  return out;
}

export function isTradingDay(date: string): boolean {
  return !isWeekend(date) && !nyseHolidays(Number(date.slice(0, 4))).has(date);
}

/** Sessions that end at 1pm: the day after Thanksgiving, and July 3 and Christmas Eve when they are trading days. */
export function isEarlyClose(date: string): boolean {
  if (!isTradingDay(date)) return false;
  return /-(?:07-03|12-24)$/.test(date) || date === addDays(nth(Number(date.slice(0, 4)), 11, 4, 4), 1);
}
const closeMinute = (date: string) => (isEarlyClose(date) ? EARLY_CLOSE_MIN : CLOSE_MIN);

/** The last trading day on or before `date`. */
export function sessionOnOrBefore(date: string): string {
  let d = date;
  while (!isTradingDay(d)) d = addDays(d, -1);
  return d;
}

/** The trading day `n` sessions after `date`. */
export function addSessions(date: string, n: number): string {
  let d = date;
  for (let left = n; left > 0;) { d = addDays(d, 1); if (isTradingDay(d)) left--; }
  return d;
}

/** The calendar date and minute of day somewhere. */
function localParts(now: Date, timeZone: string): { date: string; minute: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}

/** A date's calendar day in an exchange's own time zone (how a daily bar is dated). */
export const localDate = (now: Date, timeZone: string): string => localParts(now, timeZone).date;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Today’s close", "Yesterday’s close", "Friday’s close", then "Dec 18 close". */
export function closeLabel(date: string, today: string): string {
  const days = Math.round((utc(today) - utc(date)) / DAY_MS);
  if (days === 0) return "Today’s close";
  if (days === 1) return "Yesterday’s close";
  if (days > 1 && days <= 6) return `${WEEKDAYS[weekday(date)]}’s close`;
  return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))} close`;
}

const NEW_YORK = "America/New_York";

export function marketClock(now: Date = new Date()): MarketClock {
  const { date: today, minute } = localParts(now, NEW_YORK);
  const trading = isTradingDay(today);
  const lastSession = trading && minute >= closeMinute(today) ? today : sessionOnOrBefore(addDays(today, -1));
  return {
    today,
    lastSession,
    isOpen: trading && minute >= OPEN_MIN && minute < closeMinute(today),
    closeLabel: closeLabel(lastSession, today),
  };
}

// ---------------------------------------------------------------- daily bars

/** Exchange time zone and the minute of day its closing price is settled by. */
const VENUES: Record<string, [string, number]> = {
  T: ["Asia/Tokyo", 15 * 60 + 30], HK: ["Asia/Hong_Kong", 16 * 60 + 10], SS: ["Asia/Shanghai", 15 * 60], SZ: ["Asia/Shanghai", 15 * 60],
  KS: ["Asia/Seoul", 15 * 60 + 30], KQ: ["Asia/Seoul", 15 * 60 + 30], TW: ["Asia/Taipei", 13 * 60 + 30], TWO: ["Asia/Taipei", 13 * 60 + 30],
  SI: ["Asia/Singapore", 17 * 60 + 10], NS: ["Asia/Kolkata", 15 * 60 + 30], BO: ["Asia/Kolkata", 15 * 60 + 30],
  AX: ["Australia/Sydney", 16 * 60 + 10], NZ: ["Pacific/Auckland", 17 * 60], L: ["Europe/London", 16 * 60 + 35], IR: ["Europe/Dublin", 16 * 60 + 35],
  TO: ["America/Toronto", 16 * 60], V: ["America/Toronto", 16 * 60], MX: ["America/Mexico_City", 15 * 60], SA: ["America/Sao_Paulo", 18 * 60],
};
const EUROPE: [string, number] = ["Europe/Paris", 17 * 60 + 40];
const EUROPEAN = new Set(["DE", "F", "PA", "MI", "SW", "AS", "BR", "LS", "MC", "VI", "ST", "OL", "CO", "HE", "WA", "AT"]);

const backToWeekday = (d: string) => { while (isWeekend(d)) d = addDays(d, -1); return d; };

/**
 * The newest daily bar that can be FINISHED for a symbol right now.
 *
 * Providers include the day in progress in a "daily" series. Shown as a close,
 * that is an intraday price wearing the wrong label, so anything newer than
 * this is dropped. It also tells the price cache when there is something newer
 * to fetch, instead of refetching on a UTC-midnight timer.
 */
export function lastFinishedBar(priced: string, now: Date = new Date()): string {
  // Coins trade all day, every day: a bar is a UTC day, finished at midnight.
  if (/-(USD|EUR|GBP)$/.test(priced)) return addDays(iso(now.getTime()), -1);
  // FX and futures roll at 5pm New York, and keep trading on US holidays.
  if (/=[XF]$/.test(priced)) {
    const { date, minute } = localParts(now, NEW_YORK);
    return backToWeekday(minute >= 17 * 60 + SETTLE_MIN ? date : addDays(date, -1));
  }
  const dot = priced.lastIndexOf(".");
  const suffix = dot > 0 ? priced.slice(dot + 1) : "";
  const venue = VENUES[suffix] ?? (EUROPEAN.has(suffix) ? EUROPE : null);
  if (venue) {
    const { date, minute } = localParts(now, venue[0]);
    return backToWeekday(minute >= venue[1] + SETTLE_MIN ? date : addDays(date, -1));
  }
  const { date, minute } = localParts(now, NEW_YORK);
  return sessionOnOrBefore(minute >= closeMinute(date) + SETTLE_MIN ? date : addDays(date, -1));
}

/** The date `n` of this instrument's own trading days ahead of `date`. */
export function barsAhead(priced: string, date: string, n: number): string {
  if (/-(USD|EUR|GBP)$/.test(priced)) return addDays(date, n);
  if (!yahooOnly(priced) || priced.startsWith("^")) return addSessions(date, n);
  let d = date;
  for (let left = n; left > 0;) { d = addDays(d, 1); if (!isWeekend(d)) left--; }
  return d;
}
