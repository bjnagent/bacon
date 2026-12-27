// The ideas already in front of the reader when a new brief is written.
//
// The desk had no memory of its own briefs, so it filed the same idea as news
// every day it still looked good: gold miners nine times, the yen fourteen. It
// is told what stands, since when, and what the price has done, and has to say
// what changed.

import type { SupabaseClient } from "@supabase/supabase-js";
import { clip, nameKey, oneLine } from "./briefText";
import { HISTORY_BRIEFS, toDailyBrief, type BriefRow } from "./briefView";
import { resolveInstrument } from "./instruments";
import { swallowed } from "./log";
import { closeOnOrBefore, type DailySeries } from "./market";
import { movePct } from "./marketTypes";
import { getCachedSeriesMany } from "./priceCache";

export interface StandingIdea {
  name: string;
  ticker: string;
  verb: string;
  firstFlagged: string;
  /** Briefs in a row that have carried it. 0: it had already left, last seen on `firstFlagged`. */
  run: number;
  kill: string;
  /** Percent move from the close on the day it was first flagged. */
  since: number | null;
  asOf: string | null;
  /** The nightly check told the reader its kill condition had happened: when, and what. */
  broken?: Alert | null;
}

interface Alert { date: string; why: string }

/**
 * What the nightly check said about an idea, as kept on a brief. The alert holds
 * only a ticker and a name; the idea's own class says what those letters mean.
 */
export function alertOn(row: Pick<BriefRow, "brief_date" | "kill_alert">, o: { symbol: string | null; name: string; cls?: string | null }): Alert | null {
  const alert = row.kill_alert as { at?: unknown; items?: unknown } | null | undefined;   // jsonb: checked, not trusted
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  for (const k of (Array.isArray(alert?.items) ? alert.items : []) as ({ ticker?: unknown; name?: unknown; why?: unknown; at?: unknown } | null)[]) {
    const ticker = text(k?.ticker), name = text(k?.name);
    const isIt = (!!o.symbol && resolveInstrument(ticker, name, o.cls)?.priced === o.symbol) || (!!name && nameKey(name) === nameKey(o.name));
    if (isIt) return { date: (/^\d{4}-\d{2}-\d{2}/.exec(text(k?.at) || text(alert?.at)) ?? [text(row.brief_date).slice(0, 10)])[0], why: clip(oneLine(text(k?.why)), 220) };
  }
  return null;
}

/** After this long without a brief, nothing is "standing" any more. */
const STALE_DAYS = 14;

/** Pure. `rows` are the account's own briefs. One written today is not built on, so a second run doesn't repeat the first, but what the check said about it counts. */
export function standingFrom(rows: BriefRow[], today: string, series: (symbol: string) => DailySeries | null | undefined): StandingIdea[] {
  const day = (r: BriefRow) => String(r.brief_date ?? "").slice(0, 10);
  const [latest, ...older] = rows.filter((r) => day(r) < today).sort((a, b) => (day(a) < day(b) ? 1 : -1));
  const todays = rows.filter((r) => day(r) === today);
  if (!latest || (Date.parse(today) - Date.parse(String(latest.brief_date))) / 86_400_000 > STALE_DAYS) return [];
  const current = toDailyBrief(latest, older, { levels: false }).items;
  const seen = new Set(current.map((o) => o.symbol ?? nameKey(o.name)));
  // The check goes on after an idea leaves the brief, so one can come back the day after the reader was told it is wrong.
  const left = [...todays, ...older].filter((row) => row.kill_alert).flatMap((row) => toDailyBrief(row, [], { levels: false }).items.flatMap((o): StandingIdea[] => {
    const broken = alertOn(row, o), key = o.symbol ?? nameKey(o.name);
    if (!broken || (Date.parse(today) - Date.parse(broken.date)) / 86_400_000 > STALE_DAYS || seen.has(key)) return [];
    seen.add(key);
    return [{ name: o.name, ticker: o.ticker, verb: o.verb, firstFlagged: o.firstFlagged, run: 0, kill: o.kill, since: null, asOf: null, broken }];
  }));
  return [...current.map((o) => {
    const s = o.symbol ? series(o.symbol) : null;
    const from = s ? closeOnOrBefore(s, o.firstFlagged) : null, last = s?.bars[0];
    return {
      name: o.name, ticker: o.ticker, verb: o.verb, firstFlagged: o.firstFlagged, run: o.run, kill: o.kill,
      since: from && last && last.date > from.date ? movePct(from.close, last.close) : null,
      asOf: last?.date ?? null,
      broken: [...todays, latest].map((row) => alertOn(row, o)).find(Boolean) ?? null,
    };
  }), ...left];
}

/** Best effort: a brief is still worth writing without its history. */
export async function getStanding(sb: SupabaseClient, userId: string, now: Date = new Date()): Promise<StandingIdea[]> {
  try {
    const { data, error } = await sb.from("daily_briefs").select("id,brief_date,created_at,intro,caveat,items,kill_alert")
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
