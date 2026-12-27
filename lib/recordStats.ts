// Which filed calls count, and what they add up to. Pure and client-safe.
//
// The desk re-filed the same idea as a new call every morning it still looked
// good: gold miners nine times, the yen fourteen times under two spellings. One
// opinion, held for a fortnight, was fourteen results. And it filed baskets and
// sentences, which were then graded on whichever ticker came first.
//
// So before anything is averaged, a run of the same idea becomes the one call it
// is, counted from the day it was first made, and calls that name no single
// instrument leave the score. Neither rule looks at how a call turned out, and
// both are counted, so a reader can see what was set aside.

import { expectedDirection } from "./callDirection";
import { isGradeable, resolveInstrument } from "./instruments";

/** calls.graded_symbol for a call that names no single thing to price. */
export const VOID = "void";

/** The same call filed again within this many days of the last time is the same call. */
const RUN_GAP_DAYS = 14;

/** The columns this arithmetic needs; `PublicCall` and `RecordCall` both fit. */
export interface FiledCall {
  instrument: string;
  action: string;
  source: string;
  /** YYYY-MM-DD */
  calledAt: string;
  /** The day it ends. */
  horizonDate?: string;
  /** What it was priced on. Null or absent on rows graded before that was recorded. */
  gradedSymbol?: string | null;
  actualPct: number | null;
  benchPct: number | null;
  hit: boolean | null;
}

type Identity = Pick<FiledCall, "instrument" | "action" | "source" | "gradedSymbol">;

/** Names no single instrument: marked so by grading, or plain from the text on a row grading hasn't reached. */
export function isVoidCall(c: Identity): boolean {
  if (c.gradedSymbol) return c.gradedSymbol === VOID;
  if (c.source === "property") return false;
  const ins = resolveInstrument(c.instrument);
  return !ins || !isGradeable(ins);
}

/** Two spellings of one instrument share this: "USD/JPY" and "USDJPY", "BTC" and "BTC-USD". */
export function callKey(c: Identity): string {
  const known = c.gradedSymbol && c.gradedSymbol !== VOID ? c.gradedSymbol : c.source === "property" ? null : resolveInstrument(c.instrument)?.priced;
  return (known ?? c.instrument).trim().toUpperCase();
}

const daysBetween = (a: string, b: string) => (Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86_400_000;

/**
 * Fed calls oldest first, says whether each repeats the one before it: the same
 * direction again while that call is still open, or within a fortnight of the
 * last time it was made. A repeat doesn't move the first call's end date.
 *
 * Buy after Buy is a repeat; Buy after Avoid is a new call. A Watch in between
 * doesn't make the second Buy new, because nobody took the first one back.
 * Shared with lib/calls, which uses it to decide what to file.
 */
export function repeatTracker(): (key: string, action: string, date: string, ends?: string) => boolean {
  const last = new Map<string, { dir: 1 | -1 | null; date: string; ends: string }>();
  return (key, action, date, ends = "") => {
    const dir = expectedDirection(action);
    const directional = last.get(`${key}|dir`), any = last.get(key);
    const prev = dir == null ? any : directional;
    const repeat = !!prev && prev.dir === dir && (date < prev.ends || daysBetween(prev.date, date) <= RUN_GAP_DAYS);
    const now = { dir, date, ends: repeat ? prev.ends : ends };
    last.set(key, now);
    if (dir != null) last.set(`${key}|dir`, now);
    return repeat;
  };
}

export interface Counted<T> {
  /** One per idea: the first filing of each run. In the order given, like the other two. */
  counted: T[];
  repeats: T[];
  voids: T[];
}

export function countedCalls<T extends Identity & Pick<FiledCall, "calledAt" | "horizonDate">>(calls: T[]): Counted<T> {
  const isRepeat = repeatTracker(), repeats = new Set<T>(), voids = new Set<T>();
  const oldestFirst = [...calls].sort((a, b) => (a.calledAt < b.calledAt ? -1 : a.calledAt > b.calledAt ? 1 : 0));
  for (const c of oldestFirst) {
    if (isVoidCall(c)) voids.add(c);
    else if (isRepeat(callKey(c), c.action, c.calledAt, c.horizonDate)) repeats.add(c);
  }
  return {
    counted: calls.filter((c) => !repeats.has(c) && !voids.has(c)),
    repeats: calls.filter((c) => repeats.has(c)),
    voids: calls.filter((c) => voids.has(c)),
  };
}

export interface RecordStats {
  /** Every row, before anything is set aside. */
  filed: number;
  /** Counted calls that said which way and have a price. */
  graded: number;
  hits: number;
  hitRatePct: number | null;
  /** The two averages cover the same calls over the same days: the graded calls to buy that have a benchmark. */
  benchmarked: number;
  avgMovePct: number | null;
  avgSpyPct: number | null;
  /** Filings folded into the call they repeat, and calls that name no single instrument. */
  repeats: number;
  voids: number;
}

export function recordStats(calls: FiledCall[]): RecordStats {
  const { counted, repeats, voids } = countedCalls(calls);
  const graded = counted.filter((c) => c.hit != null);
  const benched = graded.filter((c) => expectedDirection(c.action) === 1 && c.actualPct != null && c.benchPct != null);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const hits = graded.filter((c) => c.hit).length;
  return {
    filed: calls.length,
    graded: graded.length, hits, hitRatePct: graded.length ? (hits / graded.length) * 100 : null,
    benchmarked: benched.length, avgMovePct: mean(benched.map((c) => c.actualPct!)), avgSpyPct: mean(benched.map((c) => c.benchPct!)),
    repeats: repeats.length, voids: voids.length,
  };
}
