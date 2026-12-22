import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { toDailyBrief } from "@/lib/briefView";
import { expectedDirection } from "@/lib/calls";
import { isGradeable, resolveInstrument } from "@/lib/instruments";
import { orNull, swallowed } from "@/lib/log";
import type { DailyBar } from "@/lib/market";
import { closeAt, movePct, type DailyBrief, type SeriesPoint } from "@/lib/marketTypes";
import { getCachedSeries } from "@/lib/priceCache";

// "A real one, a month later": one past house brief on the landing page, with
// what each idea has done since. Server-only, like lib/houseRecordServer.
//
// It is the most persuasive thing on the page, so it is held to the same rules
// as the public record:
//
//   1. THE DATE PICKS THE BRIEF. `pickAged` sees dates and nothing else, so a
//      flattering brief cannot be chosen, by accident or on purpose.
//   2. EVERY IDEA IS LISTED. One that went wrong, one with no direction and one
//      that can't be priced all keep their row and say so. (An item the writer
//      never finished is dropped by lib/briefView, which can't see prices.)
//   3. ONE WINDOW. Every idea and the S&P 500 are measured from the brief's
//      date to the same session, so the comparison is like for like.
//   4. HOUSE ACCOUNT ONLY, and never its entry, stop or size: `AgedIdea` has no
//      field to put them in.

/** The brief closest to this many days old… */
export const TARGET_AGE = 30;
/** …and never outside this range: "a month later" has to stay true. */
export const AGE_RANGE = [28, 35] as const;
/** What the S&P 500 is measured with, the same as the public record. */
const BENCHMARK = "SPY";

/** right / wrong: how a directional call has gone. watch: it named no direction. unpriced: no price to judge by. */
export type AgedOutcome = "right" | "wrong" | "watch" | "unpriced";

export interface AgedIdea {
  id: string;
  name: string;
  ticker: string;
  verb: string;
  hook: string;
  thesis: string;
  kill: string;
  /** Percent move over the window; null when it can't be priced. */
  move: number | null;
  outcome: AgedOutcome;
}

export interface AgedBrief {
  /** YYYY-MM-DD the brief was written for. */
  briefDate: string;
  /** Its age when this was built. */
  days: number;
  headline: string | null;
  read: string | null;
  /** The session every move is measured to. */
  asOf: string;
  /** The S&P 500 over the same window. */
  bench: number;
  ideas: AgedIdea[];
  /** Directional, priced ideas, and how many went the way the brief said. */
  directional: number;
  right: number;
}

const DAY = 86_400_000;
const ageInDays = (date: string, today: string): number =>
  Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / DAY);
const daysBefore = (today: string, n: number): string =>
  new Date(Date.parse(`${today}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);

/** The date nearest 30 days ago within the range (the older one on a tie), or null. */
export function pickAged(dates: string[], today: string): string | null {
  const [min, max] = AGE_RANGE;
  return dates
    .map((d) => d.slice(0, 10))
    .map((date) => ({ date, age: ageInDays(date, today) }))
    .filter((x) => x.age >= min && x.age <= max)
    .sort((a, b) => Math.abs(a.age - TARGET_AGE) - Math.abs(b.age - TARGET_AGE) || b.age - a.age)[0]?.date ?? null;
}

/** Newest-first bars (how they are cached) to oldest-first points (what `closeAt` reads). */
const toPoints = (bars: DailyBar[] | null | undefined): SeriesPoint[] =>
  (bars ?? []).map((b) => ({ d: b.date, c: b.close })).sort((a, b) => (a.d < b.d ? -1 : 1));

/**
 * Measure a brief against what happened next. Null when the benchmark can't
 * cover the window: without the S&P 500 beside it, a move says very little.
 */
export function measureAged(brief: DailyBrief, bars: (symbol: string) => DailyBar[] | null | undefined, today: string): AgedBrief | null {
  const from = brief.briefDate;
  if (!from || !brief.items.length) return null;

  const spy = toPoints(bars(BENCHMARK));
  const asOf = spy[spy.length - 1]?.d;
  if (!asOf || asOf <= from) return null;
  const bench = moveOver(spy, from, asOf);
  if (bench == null) return null;

  const ideas = brief.items.map((it): AgedIdea => {
    const all = it.symbol ? toPoints(bars(it.symbol)) : [];
    const move = moveOver(all, from, asOf);
    const ins = resolveInstrument(it.symbol, it.name, it.cls);
    // A yield falls when "buy the bond" works, so it is shown but never judged.
    const direction = ins && !isGradeable(ins) ? null : expectedDirection(it.verb);
    return {
      id: it.id, name: it.name, ticker: it.ticker, verb: it.verb, hook: it.hook, thesis: it.thesis, kill: it.kill,
      move,
      outcome: move == null ? "unpriced" : direction == null ? "watch" : (direction === 1 ? move > 0 : move < 0) ? "right" : "wrong",
    };
  });
  const judged = ideas.filter((i) => i.outcome === "right" || i.outcome === "wrong");

  return {
    briefDate: from, days: ageInDays(from, today), headline: brief.headline, read: brief.read,
    asOf, bench, ideas,
    directional: judged.length, right: judged.filter((i) => i.outcome === "right").length,
  };
}

/** A close may be this many days older than the date asked for (weekends, holidays) before it isn't that date's price. */
const STALE_DAYS = 6;

/** Close on or before `from` to close on or before `to`; null unless the series really covers both ends. */
function moveOver(points: SeriesPoint[], from: string, to: string): number | null {
  const a = closeAt(points, from), b = closeAt(points, to);
  if (!a || !b || a.d === b.d) return null;
  if (ageInDays(a.d, from) > STALE_DAYS || ageInDays(b.d, to) > STALE_DAYS) return null;
  return movePct(a.c, b.c);
}

/** Throws on a failure that should be retried, so the cache never stores one. */
async function fetchAgedBrief(houseId: string, today: string): Promise<AgedBrief | null> {
  const db = createAdminClient();
  const mine = () => db.from("daily_briefs");

  // Dates alone come back first, so nothing about how a brief did can reach the choice.
  const { data: dated, error } = await mine().select("brief_date").eq("user_id", houseId)
    .gte("brief_date", daysBefore(today, AGE_RANGE[1])).lte("brief_date", daysBefore(today, AGE_RANGE[0]));
  if (error) throw new Error(error.message);
  const date = pickAged((dated ?? []).map((r) => String(r.brief_date)), today);
  if (!date) return null;

  const { data: row, error: rowError } = await mine().select("id,brief_date,created_at,intro,caveat,items")
    .eq("user_id", houseId).eq("brief_date", date).maybeSingle();
  if (rowError) throw new Error(rowError.message);
  const brief = row ? toDailyBrief(row, [], { levels: false }) : null;
  if (!brief?.items.length) return null;

  const symbols = [...new Set([BENCHMARK, ...brief.items.map((i) => i.symbol).filter((x): x is string => !!x)])];
  const series = new Map(await Promise.all(symbols.map(async (sym) =>
    [sym, (await getCachedSeries(db, sym, date).catch(orNull(`aged brief: ${sym}`)))?.bars ?? null] as const)));

  if (!series.get(BENCHMARK)) throw new Error("no benchmark prices");
  return measureAged(brief, (s) => series.get(s), today);
}

// Keyed by the day, so a new day is a new brief; refreshed every few hours
// because the day's prices land after the US close. See lib/houseRecordServer
// for why this is `unstable_cache` and not `use cache`.
const cachedAgedBrief = unstable_cache(fetchAgedBrief, ["aged-brief"], { revalidate: 6 * 60 * 60, tags: ["aged-brief"] });

/** The section's data, or null when there is nothing honest to show. */
export async function getAgedBrief(now: Date = new Date()): Promise<AgedBrief | null> {
  const houseId = process.env.HOUSE_USER_ID;
  if (!houseId) return null;
  try {
    return await cachedAgedBrief(houseId, now.toISOString().slice(0, 10));
  } catch (e) {
    swallowed("aged brief", e);
    return null;
  }
}
