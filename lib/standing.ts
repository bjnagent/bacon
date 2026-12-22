// The ideas already in front of the reader when a new brief is written.
//
// The desk had no memory of its own briefs, so it filed the same idea as news
// every day it still looked good: gold miners nine times, the yen fourteen. It
// is told what stands, since when, and what the price has done, and has to say
// what changed.

import type { SupabaseClient } from "@supabase/supabase-js";
import { HISTORY_BRIEFS, toDailyBrief, type BriefRow } from "./briefView";
import { swallowed } from "./log";
import { closeOnOrBefore, type DailySeries } from "./market";
import { movePct } from "./marketTypes";
import { getCachedSeriesMany } from "./priceCache";

export interface StandingIdea {
  name: string;
  ticker: string;
  verb: string;
  firstFlagged: string;
  /** Briefs in a row that have carried it. */
  run: number;
  kill: string;
  /** Percent move from the close on the day it was first flagged. */
  since: number | null;
  asOf: string | null;
}

/** After this long without a brief, nothing is "standing" any more. */
const STALE_DAYS = 14;

/** Pure. `rows` are the account's own briefs; `today` is excluded so a second run doesn't build on the first. */
export function standingFrom(rows: BriefRow[], today: string, series: (symbol: string) => DailySeries | null | undefined): StandingIdea[] {
  const past = rows.filter((r) => String(r.brief_date ?? "").slice(0, 10) < today).sort((a, b) => (String(a.brief_date) < String(b.brief_date) ? 1 : -1));
  const [latest, ...older] = past;
  if (!latest || (Date.parse(today) - Date.parse(String(latest.brief_date))) / 86_400_000 > STALE_DAYS) return [];
  return toDailyBrief(latest, older, { levels: false }).items.map((o) => {
    const s = o.symbol ? series(o.symbol) : null;
    const from = s ? closeOnOrBefore(s, o.firstFlagged) : null, last = s?.bars[0];
    return {
      name: o.name, ticker: o.ticker, verb: o.verb, firstFlagged: o.firstFlagged, run: o.run, kill: o.kill,
      since: from && last && last.date > from.date ? movePct(from.close, last.close) : null,
      asOf: last?.date ?? null,
    };
  });
}

/** Best effort: a brief is still worth writing without its history. */
export async function getStanding(sb: SupabaseClient, userId: string, now: Date = new Date()): Promise<StandingIdea[]> {
  try {
    const { data, error } = await sb.from("daily_briefs").select("id,brief_date,created_at,intro,caveat,items")
      .eq("user_id", userId).order("brief_date", { ascending: false }).limit(HISTORY_BRIEFS + 2);
    if (error) throw error;
    const rows = (Array.isArray(data) ? data : []) as BriefRow[];
    const today = now.toISOString().slice(0, 10);   // brief_date is a UTC day
    const wanted = new Set<string>();
    standingFrom(rows, today, (sym) => { wanted.add(sym); return null; });
    const series = await getCachedSeriesMany(sb, [...wanted]);
    return standingFrom(rows, today, (s) => series.get(s));
  } catch (err) {
    swallowed("brief: standing ideas", err);
    return [];
  }
}
