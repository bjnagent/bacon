// The calibration loop. Bacon now makes explicit calls; this module makes it
// ACCOUNTABLE for them: every call is stored with context at call time
// (including community crowding), graded later against real prices + SPY
// (deterministic math, no model — math can't flatter itself), and aggregated
// into a calibration memo injected back into the prompts. Cohorts below a
// minimum sample size stay OUT of the memo — learning from noise is worse than
// not learning.

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./allRows";
import { isUuid } from "./billing";
import { callAction, expectedDirection, wentAsCalled } from "./callDirection";
import { withGradedSymbol } from "./gradedSymbol";
import { isGradeable, needsClass, resolveInstrument } from "./instruments";
import { cleanTicker, closeOnOrBefore, type DailyBar, type DailySeries } from "./market";
import { mapPool } from "./pool";
import { getCachedSeries } from "./priceCache";
import { getPropertySeries, marketByKey } from "./property";
import { callKey, countedCalls, repeatTracker, VOID } from "./recordStats";
import { recordWriter } from "@/lib/supabase/records";
import { orNull, swallowed } from "@/lib/log";

export { callAction, expectedDirection };

export interface NewCall {
  source: "brief" | "analyze" | "property";
  instrument: string;
  /** Company or asset name and class, when known: "HG" is copper or an insurer depending on them. */
  name?: string | null;
  cls?: string | null;
  action: string;        // free text; first word is the action
  conviction?: number | null;
  targetText?: string;
  horizonDays: number;
  crowded?: string | null; // hot | warm | quiet
}

// ---------- pure helpers (unit-tested) ----------

// A percentage or a range of them: "+12%", "−10%", "+15-20%", "10% to 15%". A
// hyphen between two numbers is a range; before the first it is a minus.
const PCT = /(?<![\d.])(?:(?<![\w%)])([-+−–]))?(\d+(?:\.\d+)?)\s*%?\s*(?:(-|–|—|to)\s*([-+−]?)\s*(\d+(?:\.\d+)?)\s*)?%/;
/** A fall put in words: "down 10-15%", "5% downside". */
const FALL_BEFORE = /\b(?:down|falls?|drops?|declines?|lower)(?: (?:by|of|about))* ?$/i, FALL_AFTER = /^ ?(?:down(?:side)?|falls?|drops?|declines?|lower)\b/i;
/** A price or a range of them: "$160", "$1.2M", "$150-170", "$150 to $170". After a spaced dash the second needs its own $: "$160 — 12 months". */
const PRICE = /\$\s?(\d[\d,]*(?:\.\d+)?)([a-z]*)(?:(?:[-–]|\s*(?:[-–—]\s*\$|to\s+\$?)\s?)(\d[\d,]*(?:\.\d+)?)(?![\d.,]*\s?%)([a-z]*))?/i;
/** As much of a target as is stored, and so as much as is read. */
const TARGET_CHARS = 300;
const withSign = (sign: string | undefined, n: string) => (sign && sign !== "+" ? -Number(n) : Number(n));

// Pull the base-case number out of a free-text target line.
// "base $160" / "$160 base est." → {base:160, kind:'price'}; "base +12%" → pct.
// Prefer the "base …" clause (bounded by the bear/bull clauses, NOT by commas —
// numbers like $1,450 carry commas); fall back to the first number anywhere.
export function parseTargets(target: string | null | undefined): { base: number; kind: "price" | "pct" } | null {
  if (!target) return null;
  const text = target.slice(0, TARGET_CHARS);
  const scan = (s: string): { base: number; kind: "price" | "pct" } | null => {
    // Prefer an explicit $ PRICE over an incidental %: "base $160 (+12%)" is a
    // $160 price target, not a 12% target. Scale a magnitude suffix attached to
    // the number ($1.2M → 1_200_000) so it isn't read as 1.2.
    const price = s.match(PRICE);
    if (price) {
      const [, from, unit, to, unit2] = price;
      const money = (n: string, suf: string) => Number(n.replace(/,/g, "")) * (/^(t|tn|trillion)$/i.test(suf) ? 1e12
        : /^(b|bn|billion)$/i.test(suf) ? 1e9
        : /^(m|mm|million)$/i.test(suf) ? 1e6
        : /^k$/i.test(suf) ? 1e3 : 1);
      const lo = money(from, unit || unit2), hi = to ? money(to, unit2 || unit) : lo;
      return { base: hi > lo ? (lo + hi) / 2 : lo, kind: "price" };
    }
    const pct = s.match(PCT);
    if (!pct) return null;
    const [all, said, from, dash, sign2, to] = pct, at = pct.index!, end = at + all.length;
    const sign = said ?? (FALL_BEFORE.test(s.slice(0, at)) || FALL_AFTER.test(s.slice(end)) ? "-" : undefined);
    const lo = withSign(sign, from);
    // A range is worth its middle. Joined by a dash its two ends share one sign: "−10-15%".
    return { base: to ? (lo + withSign(sign2 || (dash !== "to" || !said ? sign : ""), to)) / 2 : lo, kind: "pct" };
  };
  const clause = text.match(/\bbase\b[\s\S]*?(?=bear|bull|;|$)/i)?.[0];
  // With a bear case and no base case, the first number is the bear case: not a target.
  return (clause ? scan(clause) : null) ?? (/\bbear\b/i.test(text) ? null : scan(text));
}

// Parse an analysis VERDICT block into a recordable call.
// "Buy · conviction 4/5\n12-mo estimates: bear $120, base $160 …"
export function parseVerdictCall(verdict: string | undefined): { action: string; conviction: number | null; targetText: string } | null {
  if (!verdict) return null;
  const firstLine = verdict.split("\n")[0].trim();
  if (!callAction(firstLine)) return null;
  const conviction = Number(verdict.match(/conviction\s*(\d)\s*\/\s*5/i)?.[1]) || null;
  const targetText = verdict.split("\n").find((l) => /est|target|bear|base|bull/i.test(l)) ?? "";
  return { action: firstLine, conviction, targetText };
}

export const HORIZON_DAYS: Record<string, number> = { days: 30, weeks: 90, months: 180, years: 365 };
const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, wk: 7, month: 30, mo: 30, quarter: 90, year: 365, yr: 365 };
const NUMBER_WORDS = ["a", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const COUNT = String.raw`\b(\d{1,3}(?:\.\d+)?|${NUMBER_WORDS.join("|")})\b\+?`;
const STATED = new RegExp(String.raw`(?<!half )${COUNT}(?:\s*(?:-|–|—|to)\s*${COUNT})?[\s-]*(${Object.keys(UNIT_DAYS).join("|")})s?\b`);
const countOf = (n: string) => (NUMBER_WORDS.includes(n) ? Math.max(1, NUMBER_WORDS.indexOf(n)) : Number(n));
/**
 * How long a call gets. A stated range is taken at its word, to its far end:
 * "4-8 weeks" is judged at 8 weeks, over the same stretch as its target. Never
 * under 30 days, when grading starts. Without a number, a round figure per unit.
 */
export function horizonToDays(h: string | undefined, fallback = 180): number {
  const key = (h || "").toLowerCase();
  const stated = key.match(STATED);
  if (stated) return Math.min(365, Math.max(30, Math.round(countOf(stated[2] ?? stated[1]) * UNIT_DAYS[stated[3]])));
  for (const k of Object.keys(HORIZON_DAYS)) if (key.includes(k)) return HORIZON_DAYS[k];
  return fallback;
}

// ---------- recording ----------

/**
 * What a call will be priced on: a provider symbol, the market's own key for
 * property, or VOID when the text names no single thing. Decided when the call
 * is filed, while its name and class are still at hand.
 */
export function gradedSymbolFor(c: Pick<NewCall, "source" | "instrument" | "name" | "cls">): string {
  if (c.source === "property") return marketByKey(c.instrument) ? c.instrument : VOID;
  const ins = resolveInstrument(c.instrument, c.name, c.cls);
  return ins && isGradeable(ins) ? ins.priced : VOID;
}

export interface RecentCall { source: string; instrument: string; action: string; graded_symbol?: string | null; call_date: string; horizon_date: string }

/**
 * Which of these calls to file. A pure rule, so it can be tested without a database.
 *
 * One idea is one call: a call that repeats one still open (same instrument
 * however it is spelled, same direction) is not filed again. Two
 * things always are: a change of direction, and a second pass at a call already
 * filed today, which replaces it, because the better-informed call is the one
 * to grade.
 */
export function callsToFile(calls: NewCall[], recent: RecentCall[], today: string): (NewCall & { symbol: string })[] {
  const rowId = (c: { source: string; instrument: string }) => `${c.source}|${c.instrument}`;
  const filedToday = new Set(recent.filter((r) => r.call_date >= today).map(rowId));
  const isRepeat = repeatTracker();
  for (const r of [...recent].sort((a, b) => (a.call_date < b.call_date ? -1 : 1))) isRepeat(callKey({ ...r, gradedSymbol: r.graded_symbol }), r.action, r.call_date, r.horizon_date);

  const out: (NewCall & { symbol: string })[] = [], batch = new Set<string>();
  for (const call of calls) {
    if (!call.instrument || !callAction(call.action)) continue;
    const c = { ...call, instrument: call.instrument.slice(0, 60), symbol: gradedSymbolFor(call) };
    const key = callKey({ ...c, gradedSymbol: c.symbol });
    // One brief naming the same thing twice. Two rows with one key would also fail the whole upsert.
    if (batch.has(key)) continue;
    batch.add(key);
    if (!isRepeat(key, c.action, today) || filedToday.has(rowId(c))) out.push(c);
  }
  return out;
}

export async function recordCalls(sb: SupabaseClient, userId: string, calls: NewCall[]): Promise<void> {
  if (!calls.length) return;
  const callDate = new Date().toISOString().slice(0, 10); // UTC day — the dedup key
  // Calibration is additive: nothing here may block the caller.
  try {
    // No call runs for more than a year, so a year back holds every open one, and whatever was said after it.
    const yearAgo = plusDays(callDate, -365);
    const recent = await withGradedSymbol<RecentCall[]>((col) => allRows((from, to) => sb.from("calls")
      .select(`source,instrument,action,call_date,horizon_date${col ? ",graded_symbol" : ""}`)
      .eq("user_id", userId).gt("call_date", yearAgo)
      .order("id").range(from, to) as unknown as PromiseLike<{ data: RecentCall[] | null; error: null }>));
    // Unreadable history means filing a possible repeat, which the record folds away anyway.
    if (recent.error) swallowed("calls: earlier calls", recent.error);

    const unread = calls.filter((c) => !callAction(c.action)).map((c) => `${c.instrument}: ${c.action.slice(0, 40)}`);
    if (unread.length) swallowed("calls: not filed, the action isn't a call", unread.join(" | "));
    const filing = callsToFile(calls, recent.data ?? [], callDate).map((c) => {
      const t = parseTargets(c.targetText);
      const row = {
        user_id: userId, source: c.source, instrument: c.instrument,
        action: callAction(c.action), conviction: c.conviction ?? null,
        target_text: (c.targetText || "").slice(0, TARGET_CHARS), target_base: t?.base ?? null, target_kind: t?.kind ?? null,
        horizon_date: new Date(Date.now() + c.horizonDays * 86_400_000).toISOString().slice(0, 10),
        crowded: c.crowded ?? null,
        call_date: callDate,
      };
      return { row, symbol: c.symbol };
    });
    if (!filing.length) return;
    // Upsert on the (user_id, source, instrument, call_date) dedup key. Default
    // merge (NOT ignoreDuplicates) so a same-day RE-record — the user refines the
    // call from "watch" to "buy, base $200" — UPDATES the row instead of being
    // dropped; the later, better-informed call is the one the loop should grade.
    const db = recordWriter(sb);
    const { error } = await withGradedSymbol<null>((col) => db.from("calls")
      .upsert(filing.map(({ row, symbol }) => (col ? { ...row, graded_symbol: symbol } : row)), { onConflict: "user_id,source,instrument,call_date" }));
    if (error) swallowed("calls: record", error);
  } catch (err) { swallowed("calls: record", err); }
}

/** A brief's ideas as calls to file. `crowding` is keyed by ticker, as the community pulse writes it. */
export function callsFromBrief(items: { name: string; ticker: string; cls: string; action: string; target: string; horizon: string }[], crowding: Record<string, string> = {}): NewCall[] {
  return items.filter((o) => o.action).map((o) => ({
    source: "brief" as const,
    instrument: o.ticker && o.ticker !== "—" ? o.ticker : o.name,
    name: o.name, cls: o.cls,
    action: o.action, targetText: o.target,
    horizonDays: horizonToDays(o.horizon),
    crowded: crowding[resolveInstrument(o.ticker, o.name, o.cls)?.label.toUpperCase() ?? ""] ?? null,
  }));
}

// ---------- grading (deterministic; runs in the daily cron) ----------

interface CallRow {
  id: string; user_id: string; source: string; instrument: string; action: string;
  target_text: string | null;
  horizon_date: string; created_at: string; graded_symbol?: string | null;
}

/** First priced this many days after it is made. */
const GRADE_AFTER_DAYS = 30;
/** Wait this long past the end date for the closing price to be published, then use the last one there is. */
const SETTLE_GRACE_DAYS = 10;
/** A call with no price this long after the end date never will have one. */
const GIVE_UP_DAYS = 60;
/** The longest call filed is a year. An end date further out than this is not a real one. */
const MAX_SPAN_DAYS = 730;
const OPEN_BATCH = 500, HEAL_BATCH = 150, POOL = 6;
/** One member's rows in a queue while others are waiting. The room others leave is theirs to fill. */
const MEMBER_SHARE = 50;
/** Stop starting new symbols after this. The rest are picked up tomorrow. */
const BUDGET_MS = 100_000;

const plusDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

const calledOn = (r: Pick<CallRow, "created_at">) => String(r.created_at).slice(0, 10);
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d));

/** Postgres has dates JavaScript can't read ("-infinity"), and a call can't end before it starts. */
function hasRealDates(r: CallRow): boolean {
  const from = calledOn(r), to = String(r.horizon_date);
  return isDay(from) && isDay(to) && to > from && to <= plusDays(from, MAX_SPAN_DAYS);
}

export interface CallWindow { entry: DailyBar; exit: DailyBar; final: boolean }

/**
 * The two closes a call is judged on, or null when the history doesn't hold them.
 *
 * Once the end date has passed the exit is the close ON it. It used to be the
 * latest close on whatever day the job ran, so a call's result depended on when
 * it was graded: re-pricing an old call would have given it months of extra time.
 */
export function callWindow(series: DailySeries, calledOn: string, endsOn: string, today: string): CallWindow | null {
  const entry = closeOnOrBefore(series, calledOn), latest = series.bars[0];
  if (!entry || !latest || !(entry.close > 0)) return null;
  const over = today >= endsOn;
  const exit = over ? closeOnOrBefore(series, endsOn) : latest;
  // Nothing newer than the entry is not a 0% move, it is no result yet.
  if (!exit || exit.date <= entry.date) return null;
  return { entry, exit, final: over && (latest.date >= endsOn || today > plusDays(endsOn, SETTLE_GRACE_DAYS)) };
}

const pctMove = (a: number, b: number) => (b / a - 1) * 100;

/**
 * Percent the outcome landed from the stated base case. Read from the target's
 * own words: target_base holds "+15-20%" as −20 on rows filed before ranges
 * were understood.
 */
function targetError(row: CallRow, actualPct: number, exitClose: number): number | null {
  const target = parseTargets(row.target_text);
  if (!target) return null;
  if (target.kind === "pct") return actualPct - target.base;
  const ratio = exitClose / target.base;
  // "$13,500 a tonne" against a price per pound is a difference of units, not a bad target.
  return ratio > 0.2 && ratio < 5 ? (ratio - 1) * 100 : null;
}

/** The same for a row already settled, whose stored error may rest on that misread number. */
export function targetErrorOf(r: { target_text: string | null; actual_pct: number | string | null; target_err_pct: number | string | null }): number | null {
  const target = r.target_err_pct == null ? null : parseTargets(r.target_text);
  if (!target) return null;
  return target.kind === "pct" ? Number(r.actual_pct) - target.base : Number(r.target_err_pct);
}

const UNGRADED = { actual_pct: null, bench_pct: null, direction_hit: null, target_err_pct: null, graded_at: null };

/**
 * Could these letters mean two things, with nothing in the text to say which?
 * "HG" is copper and an insurer, and a remark needn't settle it: "CL (Dec
 * contract)" still reads as Colgate, where "CL (WTI)" can only be crude.
 */
const isUnclear = (instrument: string): boolean => needsClass(instrument) || needsClass(resolveInstrument(instrument)?.priced);

/**
 * For rows filed as such letters, what the same day's brief or analysis said it
 * was. Rows already marked as the company are asked about again, because some
 * were marked before anyone asked.
 */
async function classHints(admin: SupabaseClient, rows: CallRow[]): Promise<Map<string, { name?: string; cls?: string }>> {
  const out = new Map<string, { name?: string; cls?: string }>();
  const unclear = rows.filter((r) => r.source !== "property" && isUnclear(r.instrument) && (!r.graded_symbol || needsClass(r.graded_symbol)));
  if (!unclear.length) return out;
  const users = [...new Set(unclear.map((r) => r.user_id))], days = [...new Set(unclear.map((r) => String(r.created_at).slice(0, 10)))];
  const same = (a: unknown, b: string) => String(a ?? "").trim().slice(0, 60).trim().toUpperCase() === b.trim().toUpperCase();   // instruments are filed cut to 60
  try {
    const { data: briefs } = await admin.from("daily_briefs").select("user_id,brief_date,items").in("user_id", users).in("brief_date", days);
    for (const r of unclear) {
      const brief = (briefs ?? []).find((b) => b.user_id === r.user_id && String(b.brief_date) === String(r.created_at).slice(0, 10));
      const item = (Array.isArray(brief?.items) ? brief.items as ({ name?: string; ticker?: string; cls?: string } | null)[] : []).find((o) => !!o && same(o.ticker, r.instrument));
      if (item) out.set(r.id, { name: item.name, cls: item.cls });
    }
    const analysed = unclear.filter((r) => r.source === "analyze" && !out.has(r.id));
    if (analysed.length) {
      const { data } = await admin.from("analyses").select("user_id,symbol,asset_class").in("user_id", users).in("symbol", [...new Set(analysed.map((r) => r.instrument.toUpperCase()))]);
      for (const r of analysed) {
        const a = (data ?? []).find((x) => x.user_id === r.user_id && same(x.symbol, r.instrument));
        if (a) out.set(r.id, { cls: a.asset_class });
      }
    }
  } catch (err) { swallowed("grading: class hints", err); }
  return out;
}

/** The symbol to price a row on. Letters that could mean two things, with nothing to say which, are void: a coin toss is not a grade. */
function symbolOf(row: CallRow, hint: { name?: string; cls?: string } | undefined): string {
  if (row.graded_symbol && !hint) return row.graded_symbol;
  if (row.source !== "property" && !hint && isUnclear(row.instrument)) return VOID;
  return gradedSymbolFor({ source: row.source as NewCall["source"], instrument: row.instrument, name: hint?.name, cls: hint?.cls });
}

export interface GradeCounts {
  graded: number;
  finalized: number;
  /** Rows graded on the wrong instrument (or before we recorded which), priced again on their own dates. */
  healed: number;
  voided: number;
}

type Rows = PromiseLike<{ data: CallRow[] | null; error: { code?: string; message?: string } | null }>;

/**
 * The front of a queue, shared out between members: a page is read, whoever has
 * used up their share is left out of the next one, and so on until the batch is
 * full. Their other rows come last, in whatever room is left.
 */
async function fairQueue(size: number, read: (without: string[]) => Rows): Promise<CallRow[]> {
  const kept: CallRow[] = [], extra: CallRow[] = [], full: string[] = [];
  const seen = new Set<string>(), held = new Map<string, number>();
  for (let more = true; more;) {
    const { data, error } = await read(full);
    if (error) swallowed("grading: read calls", error);
    const before = full.length;
    for (const row of data ?? []) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const n = (held.get(row.user_id) ?? 0) + 1;
      held.set(row.user_id, n);
      if (n <= MEMBER_SHARE) kept.push(row); else extra.push(row);
      if (n === MEMBER_SHARE) full.push(row.user_id);
    }
    more = (data?.length ?? 0) >= size && kept.length < size && full.length > before;
  }
  return [...kept, ...extra].slice(0, size);
}

/**
 * Grade every call at least 30 days old: a running result until its end date,
 * then a final one from the close on that date. SPY is measured between the same
 * two days. Property is left without a benchmark (the S&P 500 against a housing
 * index is meaningless); FX, commodities and coins keep it, because "would the
 * money have done better in the index" is the question for all of them.
 *
 * It also repairs the past. Calls used to be priced on the first ticker-shaped
 * fragment of their text, and rows from that time have no graded_symbol. Each is
 * priced once more on what it really named, over its own dates. One that names
 * no single thing is void: no result, never counted, never tried again.
 *
 * Bounded per run by rows and by time; whatever is left is first in line tomorrow.
 */
export async function gradeCalls(admin: SupabaseClient, now: Date = new Date()): Promise<GradeCounts> {
  const counts: GradeCounts = { graded: 0, finalized: 0, healed: 0, voided: 0 };
  const stopAt = Date.now() + BUDGET_MS;
  // The public record goes first, on its own, so it never waits behind members' calls.
  const house = (process.env.HOUSE_USER_ID ?? "").trim();
  if (isUuid(house)) {
    await gradeFor(admin, now, stopAt, counts, { only: house });
    await gradeFor(admin, now, stopAt, counts, { except: house });
  } else await gradeFor(admin, now, stopAt, counts, {});
  return counts;
}

async function gradeFor(admin: SupabaseClient, now: Date, stopAt: number, counts: GradeCounts, who: { only?: string; except?: string }): Promise<void> {
  const today = now.toISOString().slice(0, 10), cutoff = new Date(now.getTime() - GRADE_AFTER_DAYS * 86_400_000).toISOString();
  const calls = (col: boolean, without: string[]) => {
    const q = admin.from("calls").select(`id,user_id,source,instrument,action,target_text,horizon_date,created_at${col ? ",graded_symbol" : ""}`);
    if (who.only) return q.eq("user_id", who.only);
    const skip = who.except ? [who.except, ...without] : without;
    return skip.length ? q.not("user_id", "in", `(${skip.join(",")})`) : q;
  };

  // Three queues, each with its own room. They used to share one, nearest end
  // date first, and once enough calls were waiting the six-month ones got no
  // price at all until they were nearly over.
  const openCalls = (col: boolean, without: string[]) => {
    const q = calls(col, without).is("graded_at", null).lte("created_at", cutoff);
    return col ? q.or(`graded_symbol.is.null,graded_symbol.neq.${VOID}`) : q;
  };
  let hasColumn = true;
  // 1. Past the end date: these get their final result.
  const due = await fairQueue(OPEN_BATCH, async (without) => {
    const page = await withGradedSymbol<CallRow[]>((col) =>
      openCalls(col, without).lte("horizon_date", today).order("horizon_date", { ascending: true }).limit(OPEN_BATCH) as unknown as Rows);
    hasColumn = page.hasColumn;
    return page;
  });
  const [first, running, old] = await Promise.all([
    // 2. Never priced. Newest first, so names no provider knows can't sit at the front forever.
    fairQueue(OPEN_BATCH, (without) => openCalls(hasColumn, without).gt("horizon_date", today).is("actual_pct", null).order("created_at", { ascending: false }).limit(OPEN_BATCH) as unknown as Rows),
    // 3. A running result to bring up to date.
    fairQueue(OPEN_BATCH, (without) => openCalls(hasColumn, without).gt("horizon_date", today).not("actual_pct", "is", null).order("horizon_date", { ascending: true }).limit(OPEN_BATCH) as unknown as Rows),
    // Without the column a repaired row can't be marked as repaired, so it would be redone every night.
    hasColumn ? fairQueue(HEAL_BATCH, (without) => calls(true, without)
      .is("graded_symbol", null).not("graded_at", "is", null).not("actual_pct", "is", null).neq("source", "property")
      .order("created_at", { ascending: true }).limit(HEAL_BATCH) as unknown as Rows) : [],
  ]);
  const settledBefore = new Set(old.map((r) => r.id));
  // In order of what matters most if the time runs out: a stale running result can wait a night.
  const all = [...due, ...first, ...old, ...running];
  const rows = all.filter(hasRealDates), voids = all.filter((r) => !hasRealDates(r));

  const save = async (row: CallRow, patch: Record<string, unknown>): Promise<boolean> => {
    const { error } = await admin.from("calls").update(patch).eq("id", row.id);
    if (error) swallowed(`grading: save ${row.instrument}`, error);
    return !error;
  };

  const hints = await classHints(admin, rows);
  const bySymbol = new Map<string, CallRow[]>();
  for (const row of rows) {
    const symbol = symbolOf(row, hints.get(row.id));
    if (symbol === VOID) { voids.push(row); continue; }
    const key = row.source === "property" ? `property:${symbol}` : symbol;
    bySymbol.set(key, [...(bySymbol.get(key) ?? []), row]);
  }
  const close = async (row: CallRow) => { if (await save(row, { ...UNGRADED, graded_symbol: VOID })) counts.voided++; };
  if (hasColumn) await mapPool(voids, POOL, close);
  if (!bySymbol.size) return;

  const oldest = (list: CallRow[]) => list.reduce((d, r) => (calledOn(r) < d ? calledOn(r) : d), calledOn(list[0]));
  const spy = await getCachedSeries(admin, "SPY", oldest(rows)).catch(orNull("grading: SPY benchmark series"));

  // Without a single price for it, giving up on a call is only fair on a night
  // when prices are coming through, and only for a listing: copper and the yen
  // don't stop trading.
  const pricesWork = !!spy && spy.bars[0]?.date >= plusDays(today, -5);
  const isShare = (symbol: string) => ["equity", "etf"].includes(resolveInstrument(symbol)?.kind ?? "");

  const gradeRow = async (row: CallRow, symbol: string, series: DailySeries | null) => {
    const mark = hasColumn ? { graded_symbol: symbol } : {};
    const w = series && callWindow(series, calledOn(row), row.horizon_date, today);
    if (!w) {
      if (settledBefore.has(row.id)) {
        // Can't be priced again tonight. Priced on the right symbol before: that
        // grade stands. On the wrong one: a wrong number can't stay on the record,
        // so the call goes back to waiting.
        await save(row, cleanTicker(row.instrument) === symbol ? mark : { ...UNGRADED, ...mark });
      } else if (hasColumn && today > plusDays(row.horizon_date, GIVE_UP_DAYS) && (series || (pricesWork && isShare(symbol)))) await close(row);
      return;
    }
    if (settledBefore.has(row.id) && !w.final) return;
    const from = row.source !== "property" && spy ? closeOnOrBefore(spy, w.entry.date) : null, to = from && spy ? closeOnOrBefore(spy, w.exit.date) : null;
    const actual = pctMove(w.entry.close, w.exit.close);
    const ok = await save(row, {
      ...mark,
      actual_pct: actual,
      bench_pct: from && to ? pctMove(from.close, to.close) : null,
      direction_hit: wentAsCalled(row.action, actual),
      ...(w.final ? { target_err_pct: targetError(row, actual, w.exit.close), graded_at: now.toISOString() } : {}),
    });
    if (!ok) return;
    if (settledBefore.has(row.id)) counts.healed++;
    else { counts.graded++; if (w.final) counts.finalized++; }
  };
  const gradeSymbol = async (key: string, list: CallRow[]) => {
    const property = list[0].source === "property", symbol = property ? key.slice("property:".length) : key;
    const series = await (property ? getPropertySeries(admin, symbol) : getCachedSeries(admin, symbol, oldest(list))).catch(orNull(`grading: price series ${symbol}`));
    for (const row of list) {
      // One row that fails must not take the rest of its symbol with it.
      try { await gradeRow(row, symbol, series); } catch (err) { swallowed(`grading: ${key} ${row.id}`, err); }
    }
  };
  const groups = [...bySymbol.entries()];
  for (let i = 0; i < groups.length && Date.now() < stopAt; i += POOL) {
    await Promise.all(groups.slice(i, i + POOL).map(([key, list]) => gradeSymbol(key, list)));
  }
}

// ---------- the calibration memo (pure aggregation; unit-tested) ----------

export interface GradedCall {
  action: string; source: string; crowded: string | null; conviction: number | null;
  actual_pct: number | null; bench_pct: number | null; direction_hit: boolean | null; target_err_pct: number | null;
}

/** Below this many graded calls a cohort is noise — kept out of the memo. */
export const CALIBRATION_MIN_N = 8;
const MIN_N = CALIBRATION_MIN_N;

export function buildCalibrationMemo(calls: GradedCall[]): string {
  const rated = calls.filter((c) => c.direction_hit != null);
  if (rated.length < MIN_N) return "";
  const hit = (xs: GradedCall[]) => xs.filter((c) => c.direction_hit).length / xs.length;
  const lines: string[] = [`${rated.length} graded calls; direction hit ${(hit(rated) * 100).toFixed(0)}%.`];

  const bulls = rated.filter((c) => expectedDirection(c.action) === 1);
  const bears = rated.filter((c) => expectedDirection(c.action) === -1);
  if (bulls.length >= MIN_N) lines.push(`Bullish calls: ${(hit(bulls) * 100).toFixed(0)}% hit (${bulls.length}).`);
  if (bears.length >= MIN_N) lines.push(`Bearish calls: ${(hit(bears) * 100).toFixed(0)}% hit (${bears.length}).`);

  const errs = calls.map((c) => c.target_err_pct).filter((e): e is number => e != null);
  if (errs.length >= MIN_N) {
    const bias = errs.reduce((s, e) => s + e, 0) / errs.length;
    lines.push(`Target bias: actuals land ${bias >= 0 ? "+" : ""}${bias.toFixed(1)}% vs your base cases — you skew ${bias < 0 ? "optimistic (aim lower)" : "conservative (aim higher)"}.`);
  }

  const hot = rated.filter((c) => c.crowded === "hot");
  const quiet = rated.filter((c) => c.crowded === "quiet");
  if (hot.length >= MIN_N && quiet.length >= MIN_N) {
    lines.push(`Crowding: your calls on HOT (hyped) names hit ${(hit(hot) * 100).toFixed(0)}% vs ${(hit(quiet) * 100).toFixed(0)}% on quiet names — weigh that before joining a loud trade.`);
  }

  const hi = rated.filter((c) => (c.conviction ?? 0) >= 4);
  const lo = rated.filter((c) => c.conviction != null && c.conviction <= 3);
  if (hi.length >= MIN_N && lo.length >= MIN_N && hit(hi) < hit(lo)) {
    lines.push(`Confidence check: high-conviction calls hit ${(hit(hi) * 100).toFixed(0)}% vs ${(hit(lo) * 100).toFixed(0)}% for lower conviction — your strongest feelings are not your best calls.`);
  }
  return lines.join(" ");
}

/** Stored rows in the shape lib/recordStats collapses. */
const asFiled = <T extends { instrument: string; action: string; source: string; created_at: string; horizon_date: string; graded_symbol?: string | null }>(r: T) =>
  ({ ...r, calledAt: String(r.created_at).slice(0, 10), horizonDate: r.horizon_date, gradedSymbol: r.graded_symbol });

// Fetch + build, for prompt injection. Empty string until enough history exists.
// One idea is one lesson: fourteen filings of the same yen call used to weigh
// fourteen times in what the desk was told about itself.
// `userId` is named even though row security already limits a member's own
// client: the nightly job's client sees everyone's calls.
export async function getCalibrationMemo(sb: SupabaseClient, userId: string): Promise<string> {
  try {
    type Row = GradedCall & { instrument: string; created_at: string; horizon_date: string; target_text: string | null; graded_symbol?: string | null };
    const { data } = await withGradedSymbol<Row[]>((col) => sb.from("calls")
      .select(`instrument,action,source,crowded,conviction,actual_pct,bench_pct,direction_hit,target_err_pct,target_text,created_at,horizon_date${col ? ",graded_symbol" : ""}`)
      .eq("user_id", userId).not("actual_pct", "is", null)
      .order("created_at", { ascending: false }).limit(400) as unknown as PromiseLike<{ data: Row[] | null; error: null }>);
    return buildCalibrationMemo(countedCalls((data ?? []).map(asFiled)).counted.map((r) => ({ ...r, target_err_pct: targetErrorOf(r) })));
  } catch { return ""; }
}

// ---------- per-name reflection memory (episodic; unit-tested) ----------
//
// The aggregate memo above is STATISTICAL — it needs a cohort (MIN_N) before it
// says anything. This one is EPISODIC: what did we say about THIS exact name
// before, and what actually happened? Even a single prior call is useful, for
// two reasons an advisor cannot ignore:
//   1. Accountability — the model sees its own realized result on this name.
//   2. Consistency — it must not silently flip a recent call without saying
//      what changed. Flip-flopping with no stated cause is how a "desk" loses
//      credibility, and it's invisible without this memory.
// Deliberately NOT gated on a minimum sample: one prior call is the signal.

export interface PastCall {
  action: string;
  conviction: number | null;
  actual_pct: number | null;
  bench_pct: number | null;
  direction_hit: boolean | null;
  target_err_pct: number | null;
  target_text: string | null;
  created_at: string;
}

const MAX_RECALLED = 5;
const signed = (n: number, dp = 1) => `${n >= 0 ? "+" : ""}${n.toFixed(dp)}%`;

export function buildInstrumentMemo(instrument: string, calls: PastCall[]): string {
  if (!calls.length) return "";
  const lines: string[] = [];
  for (const c of calls.slice(0, MAX_RECALLED)) {
    const date = String(c.created_at).slice(0, 10);
    const action = callAction(c.action) ?? (c.action || "?").toLowerCase();
    const conv = c.conviction != null ? ` (conviction ${c.conviction}/5)` : "";
    const target = c.target_text ? ` [${String(c.target_text).slice(0, 60)}]` : "";
    if (c.actual_pct == null) {
      lines.push(`- ${date}: you called ${action}${conv}${target} — still open, too early to grade.`);
      continue;
    }
    const move = signed(c.actual_pct);
    const vs = c.bench_pct != null ? ` vs SPY ${signed(c.bench_pct)}` : "";
    const hit = c.direction_hit == null ? "" : c.direction_hit ? " — direction RIGHT" : " — direction WRONG";
    const err = c.target_err_pct != null ? `; the actual landed ${signed(c.target_err_pct)} vs your base case` : "";
    lines.push(`- ${date}: you called ${action}${conv}${target} → ${move}${vs}${hit}${err}.`);
  }

  // A one-line lesson, only where there is something real to conclude.
  const rated = calls.filter((c) => c.direction_hit != null);
  if (rated.length >= 2) {
    const wins = rated.filter((c) => c.direction_hit).length;
    lines.push(`On this name you are ${wins}/${rated.length} on direction — weigh that against your instinct here.`);
  }

  return `\n\nYOUR OWN TRACK RECORD ON ${instrument.toUpperCase()} (your prior calls on THIS name, graded against real prices). Treat it as accountability, not a script: if your view here CONTRADICTS a recent call above, say explicitly what changed to justify the flip; if it repeats a call that already went wrong, explain why it is different this time:\n${lines.join("\n")}`;
}

// Strip anything that could break the PostgREST or() filter, then match the
// stored instrument case-insensitively (analyze stores the raw asset string, the
// brief a ticker), and what it was priced on, which catches other spellings.
const sanitizeInstrument = (s: string) => s.replace(/[^A-Za-z0-9./=^\- ]/g, "").trim().slice(0, 60);

export async function getInstrumentMemo(sb: SupabaseClient, rawInstrument: string, cls?: string | null): Promise<string> {
  try {
    const raw = sanitizeInstrument(rawInstrument || "");
    if (!raw) return "";
    const ins = resolveInstrument(raw, null, cls);
    const spellings = [...new Set([raw.toUpperCase(), ins?.priced, ins?.label.toUpperCase()].filter((s): s is string => !!s).map(sanitizeInstrument))];
    type Row = PastCall & { instrument: string; source: string; horizon_date: string; graded_symbol?: string | null };
    const { data } = await withGradedSymbol<Row[]>((col) => sb.from("calls")
      .select(`instrument,source,action,conviction,actual_pct,bench_pct,direction_hit,target_err_pct,target_text,created_at,horizon_date${col ? ",graded_symbol" : ""}`)
      .or([...spellings.map((c) => `instrument.ilike."${c}"`), ...(col && ins ? [`graded_symbol.eq."${ins.priced}"`] : [])].join(","))
      .order("created_at", { ascending: false })
      .limit(40) as unknown as PromiseLike<{ data: Row[] | null; error: null }>);
    // "HG" the insurer and "HG" the copper future share letters, not a history.
    const mine = (data ?? []).filter((r) => !r.graded_symbol || !ins || r.graded_symbol === ins.priced);
    return buildInstrumentMemo(raw, countedCalls(mine.map(asFiled)).counted.map((r) => ({ ...r, target_err_pct: targetErrorOf(r) })));
  } catch { return ""; }
}
