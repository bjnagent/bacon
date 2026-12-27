// The track record's pure logic: which calls count, how each one turned out, the
// headline numbers, the $10,000-per-call series and the chart's geometry. No
// React and no I/O, so the signed-in Record tab, the public /record page and the
// tests all compute from the same code.
//
// Three rules make this a record rather than marketing:
//   - Nothing is dropped for its OUTCOME. A call is left out of the score only
//     for a reason fixed on the day it was made (it repeats an earlier call, it
//     names nothing that can be priced, it states no direction), and every one
//     of those is counted out loud and still listed. Which calls those are is
//     lib/recordStats' decision, shared with the prompts and the public loader.
//   - Every headline figure comes from ONE set: settled calls that said which
//     way. The average and the $10,000 line are the calls to buy among them, and
//     calls to avoid get an average of their own: a fall there is a good result.
//   - The S&P 500 is always measured over each call's own days.

import { expectedDirection } from "@/lib/callDirection";
import type { PublicCall } from "@/lib/houseRecord";
import { shortName, tickerTag } from "@/lib/displayName";
import { resolveInstrument, withoutRemarks, type ResolvedInstrument } from "@/lib/instruments";
import { callKey, countedCalls, isVoidCall } from "@/lib/recordStats";

/** One of the signed-in account's calls, as GET /api/calibration returns it. */
export interface RecordCall extends PublicCall {
  id: string;
  /** How loud the name was when the call was filed: hot | warm | quiet. */
  crowded: string | null;
  /** Realised vs the stated base case, once the horizon has landed. */
  targetErrPct: number | null;
}

/** GET /api/calibration */
export interface RecordPayload {
  total: number;
  /** Calls graded in a direction — the count the calibration memo waits on. */
  graded: number;
  finalized: number;
  memo: string;
  /** Direction-graded calls needed before the memo says anything. */
  minGraded: number;
  calls: RecordCall[];
}

/** A call is first priced this many days after it is filed. */
export const GRADE_AFTER_DAYS = 30;
/** The hypothetical stake per call. */
export const STAKE = 10_000;

// ---------- which calls count, and how each turned out ----------

/** Any call the record can score; the in-app rows carry more. */
export type GradableCall = PublicCall;

export type Outcome = "right" | "wrong" | "open" | "ungraded";

/** Why a call is on the list but not in the score. */
export type Ungraded =
  | { reason: "void" }                       // names no single thing to price
  | { reason: "repeat"; of: string }         // the same call again; `of` is the day it was first made
  | { reason: "no-direction" };              // watch and hold

export interface ScoredCall<T extends GradableCall = GradableCall> {
  call: T;
  outcome: Outcome;
  ungraded: Ungraded | null;
}

/** The symbol a call is priced on, or null when there isn't one. For price lookups, never for the screen. */
export function pricedOn(c: GradableCall): string | null {
  if (c.source === "property" || isVoidCall(c)) return null;
  return c.gradedSymbol || c.instrument.trim() || null;
}

const KIND_CLASS: Record<ResolvedInstrument["kind"], string> = {
  equity: "Equity / Stock", etf: "ETF / Fund", index: "Equity / Stock", fx: "FX / Currency pair",
  commodity: "Commodity", crypto: "Crypto", rate: "Bond / Rates",
};

/**
 * What to call it on screen ("Copper", never "HG=F"), the tag beside it, and the
 * asset class that opens the right page. The letters alone can mean two things
 * ("HG" is copper and a company), so until grading has recorded which one was
 * priced they are shown as filed: a wrong name is worse than a bare ticker. A
 * ticker that can only be one company goes by its name.
 */
export function nameOf(c: GradableCall): { name: string; ticker: string | null; cls: string | undefined } {
  const raw = c.instrument.trim();
  if (c.source === "property" || isVoidCall(c)) return { name: raw, ticker: null, cls: undefined };
  const symbol = c.gradedSymbol ?? raw;
  const ins = resolveInstrument(symbol);
  const cls = ins ? KIND_CLASS[ins.kind] : undefined;
  // Filed by name, graded by ticker: keep the name people read.
  const said = ins ? withoutRemarks(raw) : raw;
  const filedByName = /[a-z]/.test(said) && said !== symbol;
  const name = filedByName ? said : c.company || shortName(symbol);
  return { name, ticker: tickerTag(filedByName ? symbol : said, name) || null, cls };
}

/** For each repeat, the day its call was first made. */
function firstMade<T extends GradableCall>(counted: T[], repeats: T[]): Map<T, string> {
  const same = (a: T, b: T) => callKey(a) === callKey(b) && expectedDirection(a.action) === expectedDirection(b.action);
  return new Map(repeats.map((r) => {
    const days = counted.filter((c) => c.calledAt <= r.calledAt && same(c, r)).map((c) => c.calledAt).sort();
    return [r, days[days.length - 1] ?? r.calledAt];
  }));
}

/** How a group of calls moved, and the S&P 500 over the same days. `gap` is calls minus market, in percentage points. */
export interface Average { count: number; calls: number; market: number; gap: number }

function averageOf(calls: GradableCall[]): Average | null {
  if (!calls.length) return null;
  const mean = (f: (c: GradableCall) => number) => calls.reduce((s, c) => s + f(c), 0) / calls.length;
  const own = mean((c) => c.actualPct!), market = mean((c) => c.benchPct!);
  return { count: calls.length, calls: own, market, gap: own - market };
}

export interface RecordView<T extends GradableCall = GradableCall> {
  /** Every call as filed, in the order given, with its outcome. */
  all: ScoredCall<T>[];
  /** The score: settled calls that said which way. */
  settled: T[];
  right: number;
  wrong: number;
  open: number;
  /** Open calls already priced once, and how many are going the right way so far. */
  soFar: { priced: number; right: number };
  /** Left out of the score, by reason. */
  leftOut: { repeats: number; unpriceable: number; undirected: number };
  /** Settled calls with an S&P 500 comparison. The two averages below cover exactly these. */
  benched: T[];
  /** The calls to buy. */
  average: Average | null;
  /** The calls to avoid or sell. */
  avoided: Average | null;
}

/**
 * THE adapter between stored calls and every number on the record. Both the
 * in-app and the public page read only this. lib/recordStats decides which
 * calls count; this scores the settled ones, because "went the right way" isn't
 * true of a call that can still turn round.
 */
export function recordView<T extends GradableCall>(calls: T[]): RecordView<T> {
  const { counted, repeats, voids } = countedCalls(calls);
  const first = firstMade(counted, repeats), empty = new Set(voids);
  const all = calls.map((call): ScoredCall<T> => {
    const again = first.get(call);
    const ungraded: Ungraded | null = empty.has(call) ? { reason: "void" }
      : again ? { reason: "repeat", of: again }
        : expectedDirection(call.action) == null ? { reason: "no-direction" } : null;
    if (ungraded) return { call, outcome: "ungraded", ungraded };
    const done = call.settled && call.hit != null;
    return { call, outcome: done ? (call.hit ? "right" : "wrong") : "open", ungraded: null };
  });
  const of = (o: Outcome) => all.filter((x) => x.outcome === o).map((x) => x.call);
  const settled = all.filter((x) => x.outcome === "right" || x.outcome === "wrong").map((x) => x.call);
  const running = of("open").filter((c) => c.hit != null);
  const why = (r: Ungraded["reason"]) => all.filter((x) => x.ungraded?.reason === r).length;
  const benched = settled.filter((c) => c.actualPct != null && c.benchPct != null);
  const saying = (dir: 1 | -1) => averageOf(benched.filter((c) => expectedDirection(c.action) === dir));
  return {
    all, settled,
    right: of("right").length, wrong: of("wrong").length, open: of("open").length,
    soFar: { priced: running.length, right: running.filter((c) => c.hit).length },
    leftOut: { repeats: why("repeat"), unpriceable: why("void"), undirected: why("no-direction") },
    benched,
    average: saying(1), avoided: saying(-1),
  };
}

/** Under this many settled calls the score says little either way, so say so, and don't advertise it. */
export const TOO_FEW = 20;

/** Percentage points ahead of (+) or behind (−) the S&P 500 over the call's own days. */
export const gapOf = (c: Pick<PublicCall, "actualPct" | "benchPct">): number | null =>
  c.actualPct != null && c.benchPct != null ? c.actualPct - c.benchPct : null;

/** YYYY-MM-DD plus n days, in UTC (call dates are calendar days, not instants). */
export function addDays(day: string, n: number): string {
  const t = Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(t)) return day;
  return new Date(t + n * 86_400_000).toISOString().slice(0, 10);
}

/** The day a call is first priced. */
export const pricedFrom = (c: Pick<PublicCall, "calledAt">) => addDays(c.calledAt, GRADE_AFTER_DAYS);

// ---------- what the results say ----------

export interface Lesson { key: string; lead: string; evidence: string }

/** Smaller differences than this, in percentage points, are called no difference. */
const REAL_GAP = 10;

/**
 * The calibration memo's findings in plain words, worked out from the same
 * settled calls as the headline. The memo itself (lib/calls) is written to a
 * model ("you skew optimistic, aim lower"), so it isn't shown to people. Groups
 * smaller than `min` are left out, as the memo leaves them out.
 */
export function lessons(settled: (GradableCall & Partial<Pick<RecordCall, "crowded" | "targetErrPct">>)[], min: number, max = 3): Lesson[] {
  const found: (Lesson & { size: number })[] = [];
  const right = (xs: PublicCall[]) => xs.filter((c) => c.hit).length;
  const compare = (key: string, a: PublicCall[], b: PublicCall[], says: { a: string; b: string; same: string }, evidence: (a: string, b: string) => string) => {
    if (a.length < min || b.length < min) return;
    const gap = (right(a) / a.length - right(b) / b.length) * 100;
    const size = Math.abs(gap);
    const of = (xs: PublicCall[]) => `${right(xs)} of ${xs.length}`;
    found.push({ key, size, lead: size < REAL_GAP ? says.same : gap > 0 ? says.a : says.b, evidence: evidence(of(a), of(b)) });
  };
  if (settled.length < min) return [];

  compare("direction",
    settled.filter((c) => expectedDirection(c.action) === 1), settled.filter((c) => expectedDirection(c.action) === -1),
    { a: "It spots rises better than falls.", b: "It spots falls better than rises.", same: "It is about as good at rises as at falls." },
    (a, b) => `Calls to buy went right ${a} times; calls to avoid or sell, ${b}.`);
  compare("crowding",
    settled.filter((c) => c.crowded === "quiet"), settled.filter((c) => c.crowded === "hot"),
    { a: "It does better on names few people are discussing.", b: "It does better on names everyone is discussing.", same: "How much a name is discussed has made little difference." },
    (a, b) => `Quiet names went right ${a} times; widely discussed ones, ${b}.`);
  compare("conviction",
    settled.filter((c) => (c.conviction ?? 0) >= 4), settled.filter((c) => c.conviction != null && c.conviction <= 3),
    { a: "Its most confident calls have been its better ones.", b: "Its most confident calls have been its worse ones.", same: "Being more confident hasn\u2019t made it more right." },
    (a, b) => `Confident calls went right ${a} times; less confident ones, ${b}.`);

  const errs = settled.map((c) => c.targetErrPct).filter((e): e is number => e != null);
  if (errs.length >= min) {
    const bias = errs.reduce((t, e) => t + e, 0) / errs.length;
    const by = `${Math.abs(bias).toFixed(1)}%`;
    found.push({
      key: "targets", size: Math.abs(bias),
      lead: Math.abs(bias) < 2 ? "Its price targets have been close." : bias < 0 ? "Its price targets have been too high." : "Its price targets have been too low.",
      evidence: `Prices ended ${by} ${bias < 0 ? "below" : "above"} them on average, across ${errs.length} calls.`,
    });
  }
  return found.sort((a, b) => b.size - a.size).slice(0, max).map(({ key, lead, evidence }) => ({ key, lead, evidence }));
}

// ---------- filters (for reading the list only) ----------

export type CallFilter = "all" | "open" | "right" | "wrong";

export const FILTERS: { value: CallFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "right", label: "Right" },
  { value: "wrong", label: "Wrong" },
];

export function filterCalls<T extends GradableCall>(all: ScoredCall<T>[], f: CallFilter): ScoredCall<T>[] {
  return f === "all" ? all : all.filter((x) => x.outcome === f);
}

/** The result as a word: "Right", "Wrong", "Open until Jan 14", "Not graded". */
export function resultText(x: ScoredCall, today: string): string {
  if (x.outcome === "right") return "Right";
  if (x.outcome === "wrong") return "Wrong";
  if (x.ungraded?.reason === "repeat") return `Repeat of ${fmtDay(x.ungraded.of)}`;
  if (x.outcome === "ungraded") return "Not graded";
  // Past its end date but not final yet: tonight's run hasn't reached it. Never
  // print "open until" a day that has gone.
  return x.call.horizonDate > today ? `Open until ${fmtAhead(x.call.horizonDate, today)}` : "Settling soon";
}

/** Right and settled counts for the calls each day's brief filed, by date. */
export function briefResults(all: ScoredCall[]): Map<string, { right: number; settled: number }> {
  const out = new Map<string, { right: number; settled: number }>();
  for (const x of all) {
    if (x.call.source !== "brief" || (x.outcome !== "right" && x.outcome !== "wrong")) continue;
    const day = x.call.calledAt.slice(0, 10);
    const d = out.get(day) ?? { right: 0, settled: 0 };
    out.set(day, { right: d.right + (x.outcome === "right" ? 1 : 0), settled: d.settled + 1 });
  }
  return out;
}

/** The next day an open call settles (today or later). */
export function nextSettleDate(all: ScoredCall[], today: string): string | null {
  return all.filter((x) => x.outcome === "open" && x.call.horizonDate >= today).map((x) => x.call.horizonDate).sort()[0] ?? null;
}

// ---------- the $10K-per-call series ----------

export interface ValuePoint {
  /** Filing date of the calls added at this point. */
  date: string;
  /** Calls included so far. */
  calls: number;
  invested: number;
  /** What the stakes in Bacon's calls are worth at their latest grade. */
  value: number;
  /** The same stakes in the S&P 500 over each call's own days. */
  spyValue: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Cumulative value of a hypothetical $10,000 in every call to buy, against the
 * same money in the S&P 500 over the same days: one point per filing date.
 * Nobody puts money into a name they were told to avoid, so those aren't in it.
 * Calls without that comparison (property) are left out of BOTH lines. Pass
 * `view.benched` and the gap between the last two values is exactly
 * `view.average.gap` on the money.
 */
export function buildValueSeries(calls: PublicCall[], stake = STAKE): ValuePoint[] {
  const benched = calls
    .filter((c) => expectedDirection(c.action) === 1 && c.actualPct != null && c.benchPct != null && !!c.calledAt)
    .slice()
    .sort((a, b) => (a.calledAt < b.calledAt ? -1 : a.calledAt > b.calledAt ? 1 : 0));
  const out: ValuePoint[] = [];
  let invested = 0, value = 0, spyValue = 0;
  benched.forEach((c, i) => {
    invested += stake;
    value += stake * (1 + (c.actualPct as number) / 100);
    spyValue += stake * (1 + (c.benchPct as number) / 100);
    const p: ValuePoint = { date: c.calledAt, calls: i + 1, invested, value: cents(value), spyValue: cents(spyValue) };
    if (out.length && out[out.length - 1].date === c.calledAt) out[out.length - 1] = p;
    else out.push(p);
  });
  return out;
}

// ---------- chart geometry ----------

/** Round tick values spanning [lo, hi], always including 0 when it is in range. */
export function niceTicks(lo: number, hi: number, maxTicks = 4): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0];
  if (lo === hi) { const pad = Math.abs(lo) || 1; lo -= pad; hi += pad; }
  const span = hi - lo;
  const raw = span / Math.max(1, maxTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : Math.round(v * 1e6) / 1e6);
  return ticks;
}

export interface ChartGeometry {
  width: number;
  height: number;
  plot: { left: number; right: number; top: number; bottom: number };
  /** Pixel x and the two gains (value − invested) for each point. */
  xs: number[];
  gain: number[];
  spyGain: number[];
  callsPath: string;
  spyPath: string;
  zeroY: number;
  yTicks: { value: number; y: number }[];
  /** Centre of each line's end label, pushed apart so the two never overlap. */
  labels: { calls: number; market: number };
  y: (v: number) => number;
}

/**
 * Lay the series out on a `width × height` canvas. X is real time (filing
 * date), not index, so a month with no graded calls reads as a gap rather than
 * being squeezed out. Y is the cumulative gain or loss in dollars, with $0 as
 * the level both lines start from. `gutter` is the room kept at the right for
 * the labels that name each line at its end.
 */
export function chartGeometry(points: ValuePoint[], width: number, height: number, gutter = 112, labelGap = 38): ChartGeometry {
  const left = 50, top = 10;
  const plot = { left, right: Math.max(left + 1, width - gutter), top, bottom: Math.max(top + 1, height - 26) };
  const gain = points.map((p) => p.value - p.invested);
  const spyGain = points.map((p) => p.spyValue - p.invested);
  const ticks = niceTicks(Math.min(0, ...gain, ...spyGain), Math.max(0, ...gain, ...spyGain), 3);
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const y = (v: number) => plot.bottom - ((v - lo) / (hi - lo || 1)) * (plot.bottom - plot.top);

  const ts = points.map((p) => Date.parse(`${p.date}T00:00:00Z`));
  const t0 = ts[0] ?? 0, t1 = ts[ts.length - 1] ?? 0;
  const xs = ts.map((t, i) => (t1 > t0
    ? plot.left + ((t - t0) / (t1 - t0)) * (plot.right - plot.left)
    : plot.left + (points.length > 1 ? (i / (points.length - 1)) * (plot.right - plot.left) : 0)));

  const r = (n: number) => Math.round(n * 10) / 10;
  const line = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${r(xs[i])} ${r(y(v))}`).join(" ");
  return {
    width, height, plot, xs, gain, spyGain,
    callsPath: line(gain), spyPath: line(spyGain), zeroY: y(0),
    yTicks: ticks.map((value) => ({ value, y: y(value) })),
    labels: spread(y(gain[gain.length - 1] ?? 0), y(spyGain[spyGain.length - 1] ?? 0), labelGap, plot.top + labelGap / 2 - 6, plot.bottom - labelGap / 2 + 6),
    y,
  };
}

/** Move two label centres apart to at least `gap`, inside [min, max], keeping their order. */
function spread(calls: number, market: number, gap: number, min: number, max: number) {
  const above = calls <= market;
  let hi = Math.min(calls, market), lo = Math.max(calls, market);
  if (lo - hi < gap) { const mid = (hi + lo) / 2; hi = mid - gap / 2; lo = mid + gap / 2; }
  if (hi < min) { hi = min; lo = Math.max(lo, hi + gap); }
  if (lo > max) { lo = max; hi = Math.min(hi, lo - gap); }
  return above ? { calls: hi, market: lo } : { calls: lo, market: hi };
}

/** Index of the point whose x is nearest to `px`. */
export function nearestIndex(xs: number[], px: number): number {
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - px) < Math.abs(xs[best] - px)) best = i;
  return best;
}

// ---------- formatting (locale + zone pinned, so server and client agree) ----------

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

const parseDay = (d: string) => new Date(`${String(d).slice(0, 10)}T00:00:00Z`);
const valid = (d: Date) => Number.isFinite(d.getTime());

/** "Oct 9" */
export const fmtDay = (d: string) => { const x = parseDay(d); return valid(x) ? DAY.format(x) : d; };
/** "Oct 9, 2026" */
export const fmtDate = (d: string) => { const x = parseDay(d); return valid(x) ? DATE.format(x) : d; };
/** A day still to come: "Oct 9", or with its year when it is so far off that the day alone reads as this week. */
export const fmtAhead = (d: string, today: string) => (d > addDays(today, 335) ? fmtDate(d) : fmtDay(d));
/** "Thu, Oct 9" */
export const fmtWeekday = (d: string) => { const x = parseDay(d); return valid(x) ? WEEKDAY.format(x) : d; };

/** "$10,850.25" — money figures are exact to the cent. */
export const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "$107,970" — whole dollars for headline totals. */
export const usd0 = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
/** "+$850.25" / "−$120.00" */
export const signedUsd = (n: number) => `${n >= 0 ? "+" : "−"}${usd(Math.abs(n))}`;
/** "+$7,970" — whole dollars, for headline gains. */
export const signedUsd0 = (n: number) => `${n >= 0 ? "+" : "−"}${usd0(Math.abs(n))}`;
/** Axis ticks: "+$10K", "$0", "−$2.5K". */
export function compactUsd(n: number): string {
  if (n === 0) return "$0";
  const a = Math.abs(n);
  const body = a >= 1_000_000 ? `${trim(a / 1_000_000)}M` : a >= 1000 ? `${trim(a / 1000)}K` : `${Math.round(a)}`;
  return `${n > 0 ? "+" : "−"}$${body}`;
}
const trim = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ""));
/** "+5.3%" / "−2.0%" (a real minus sign, so columns of numbers line up). */
export const pct = (n: number | null | undefined, dp = 1) =>
  n == null || !Number.isFinite(n) ? "–" : `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(dp)}%`;

/** First word of an action, sentence-cased: "accumulate" → "Accumulate". */
export function actionLabel(action: string): string {
  const head = action.trim().split(/\s/)[0];
  return head ? head[0].toUpperCase() + head.slice(1) : "Call";
}

/** "1 call", "2 calls". */
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "a, b and c" */
export const listOf = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export const SOURCE_LABEL: Record<string, string> = {
  brief: "Daily brief",
  analyze: "Full report",
  property: "Property tracker",
};

export const CROWDING_LABEL: Record<string, string> = {
  hot: "Everyone was discussing it",
  warm: "Some discussion",
  quiet: "Hardly discussed",
};
