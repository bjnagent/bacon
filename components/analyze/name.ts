// Which instrument a page is about, and what Bacon already has on it. Pure: the
// places a wrong match would put one company's price or record under another's
// name, so each rule is tested without a browser.

import { namesLead, type Company } from "@/lib/companies";
import { shortName, tickerTag } from "@/lib/displayName";
import { needsClass, resolveInstrument, type ResolvedInstrument } from "@/lib/instruments";
import { mapClass, splitSymCls } from "@/lib/lenses";
import { closeAt, movePct, type Idea, type InstrumentKind, type PriceSeries, type SeriesPoint } from "@/lib/marketTypes";
import { symbolKey, type AnalysisListItem } from "@/lib/analysisStore";
import type { ChartMark } from "@/components/charts/PriceChart";
import { pricedOn, recordView, resultText, type RecordCall, type ScoredCall } from "@/components/record/recordModel";

export const STOCK = "Equity / Stock";

/** The stored asset class for a priced instrument. An index is read like a fund: it has a trend, not filings. */
const CLASS_OF: Record<InstrumentKind, string> = {
  equity: STOCK, etf: "ETF / Fund", index: "ETF / Fund", fx: "FX / Currency pair",
  commodity: "Commodity", crypto: "Crypto", rate: "Bond / Rates",
};

const KIND_WORD: Record<InstrumentKind, string> = {
  equity: "Stock", etf: "Fund", index: "Index", fx: "Currency pair", commodity: "Commodity", crypto: "Crypto", rate: "Interest rate",
};

const CLASS_WORD: Record<string, string> = {
  [STOCK]: "Stock", "ETF / Fund": "Fund", "FX / Currency pair": "Currency pair", Crypto: "Crypto", Commodity: "Commodity", "Bond / Rates": "Bond",
};

/** One piece of evidence about the asset class. `sure`: someone filed it that way, so even "stock" settles it. */
export interface ClassHint { cls: string | null | undefined; sure?: boolean }

export interface Alternative { label: string; symbol: string; cls: string; word: string }

export interface Identity {
  symbol: string;
  ins: ResolvedInstrument | null;
  /** The key to ask the price store for. */
  priceKey: string;
  /** The symbol as people write it: "USD/JPY", "HG", "BTC". Empty for an index, whose name says it. */
  shown: string;
  /** What to call it to the analysis route, so runs of one name share one history. */
  asset: string;
  cls: string;
  /** "Stock", "Commodity"… */
  word: string;
  /** A real name when the symbol table has one ("Copper"), else null. */
  name: string | null;
  /** What to call it when nothing better is known: "Copper", "USD/JPY", "NVDA". Never a provider code. */
  title: string;
  /** The other thing these letters mean, when nothing has settled which. */
  other: Alternative | null;
}

/** The symbol as written by people, from the symbol the price comes from. */
export function shownSymbol(symbol: string, ins: ResolvedInstrument | null): string {
  if (!ins) return symbol.toUpperCase();
  const p = ins.priced;
  if (p.startsWith("^")) return "";
  let m = p.match(/^([A-Z0-9]{1,4})=F$/);
  if (m) return m[1];
  m = p.match(/^([A-Z]{3})([A-Z]{3})?=X$/);
  if (m) return m[2] ? `${m[1]}/${m[2]}` : `USD/${m[1]}`;
  m = p.match(/^([A-Z0-9]+)-USD$/);
  if (m) return m[1];
  return ins.kind === "equity" || ins.kind === "etf" ? ins.label : symbol.toUpperCase();
}

/** The commodity or coin these letters also stand for ("HG", "LINK"), if any. */
function alternative(symbol: string): Alternative | null {
  if (!needsClass(symbol)) return null;
  const stock = resolveInstrument(symbol, null, STOCK);
  for (const cls of ["Commodity", "Crypto"]) {
    const ins = resolveInstrument(symbol, null, cls);
    if (ins && ins.priced !== stock?.priced && ins.kind !== "equity") {
      return { label: ins.label, symbol: ins.priced, cls, word: KIND_WORD[ins.kind] };
    }
  }
  return null;
}

/**
 * Hints are in order of trust. "Equity / Stock" on its own settles nothing: it
 * is also what the app says when it was never told a class.
 */
export function identify(symbol: string, hints: ClassHint[] = []): Identity {
  const settled = hints.find((h) => h.cls && (h.sure || mapClass(h.cls) !== STOCK));
  const known = settled ? mapClass(settled.cls) : null;
  const ins = resolveInstrument(symbol, null, known);
  // The price route only sees letters. Where the class changes what they mean,
  // ask for the exact instrument instead.
  const priceKey = ins && resolveInstrument(symbol)?.priced !== ins.priced ? ins.priced : symbol;
  const cls = known ?? (ins ? CLASS_OF[ins.kind] : splitSymCls(symbol).cls);
  const shown = shownSymbol(symbol, ins);
  const name = ins && ins.label !== shown && ins.label !== ins.priced ? ins.label : null;
  const plain = !ins || ins.kind === "equity" || ins.kind === "etf" || ins.kind === "index" || ins.kind === "rate";
  return {
    symbol, ins, priceKey, shown, cls,
    asset: plain ? symbol : needsClass(shown) ? ins.priced : shown,
    word: ins ? (ins.kind === "equity" && cls !== STOCK ? CLASS_WORD[cls] : KIND_WORD[ins.kind]) : CLASS_WORD[cls] ?? "Name",
    name,
    title: name || shown || shortName(symbol, cls),
    other: settled || !ins ? null : alternative(symbol),
  };
}

/**
 * The small symbol beside a name, or "" when there is none worth showing: a
 * commodity is known by its name, and provider codes are never printed.
 */
export const tagFor = (id: Pick<Identity, "ins" | "shown">, name: string): string =>
  id.ins?.kind === "commodity" ? "" : tickerTag(id.shown, name);

/** A typed name worth showing. Codes like "HG=F" are how we file things, not names. */
export const typedName = (it: { symbol: string; query?: string | null }): string =>
  it.query && symbolKey(it.query) !== symbolKey(it.symbol) && !/[=^]|-USD$/i.test(it.query) ? it.query : "";

/**
 * Something people say ("Stripe", "European banks"), which can be worth a report
 * though nothing trades under it. A ticker that isn't one, an emoji, markup or a
 * mashed keyboard can't.
 */
export const readsLikeName = (id: Pick<Identity, "symbol" | "ins">): boolean =>
  !id.ins && /^[\p{L}\p{N} &.,'’()/+-]+$/u.test(id.symbol)
  && id.symbol.split(/[^\p{L}\p{N}]+/u).some((w) => w.length <= 20 && /\p{L}{3}/u.test(w) && !/^[B-DF-HJ-NP-TV-XZ\d]+$/.test(w));

// ---------------------------------------------------------------- matching

const keyOf = (s: string | null | undefined) => symbolKey(s);

/** Is this symbol, as filed elsewhere, the instrument on this page? */
export function isSame(id: Pick<Identity, "symbol" | "shown" | "ins">, symbol: string | null | undefined, cls?: string | null): boolean {
  const s = (symbol ?? "").trim();
  if (!s) return false;
  const k = keyOf(s);
  const letters = k === keyOf(id.symbol) || (!!id.shown && k === keyOf(id.shown));
  // "HG" filed with no class: the desk writes about copper, not the insurer
  // that shares its letters. Checked first, because on their own the letters
  // price as the company.
  if (needsClass(s) && !cls) return letters && (!id.ins || (id.ins.kind !== "equity" && id.ins.kind !== "etf"));
  const priced = resolveInstrument(s, null, cls)?.priced;
  if (priced && id.ins && priced === id.ins.priced) return true;
  return letters && (!needsClass(s) || !id.ins);
}

/** Today's idea about this name. */
export function ideaFor(items: Idea[] | null | undefined, id: Pick<Identity, "symbol" | "shown" | "ins">): Idea | null {
  return (items ?? []).find((o) => isSame(id, o.symbol, o.cls) || isSame(id, o.ticker, o.cls)) ?? null;
}

/** This member's analyses of this name, newest first. */
export function runsFor(items: AnalysisListItem[] | null | undefined, id: Pick<Identity, "symbol" | "shown" | "ins">): AnalysisListItem[] {
  return (items ?? []).filter((it) => isSame(id, it.symbol, it.asset_class) || isSame(id, it.query, it.asset_class));
}

// ---------------------------------------------------------------- calls

export interface PastCall {
  call: RecordCall;
  scored: ScoredCall<RecordCall>;
  /** Later filings of this same call, folded in here. */
  repeats: number;
}

/** "accumulate" → "Accumulate"; the first word of whatever was filed. */
export const verbOf = (action: string): string => {
  const head = action.trim().split(/[\s·,—–-]+/)[0] ?? "";
  return head ? head[0].toUpperCase() + head.slice(1).toLowerCase() : "Call";
};

const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;
/** A standing "watch" is filed again every morning; within this many days it is the same one. */
const SAME_CALL_DAYS = 14;

/**
 * Every call on this name, newest first. A call filed again while the first is
 * still running is one call (the record scores it once), so it is folded into
 * the first and counted. Nothing is dropped for how it turned out.
 */
export function callsFor(calls: RecordCall[] | null | undefined, id: Pick<Identity, "symbol" | "shown" | "ins">): PastCall[] {
  const mine = recordView(calls ?? []).all
    .filter(({ call }) => {
      const on = pricedOn(call);
      if (!on) return false;
      // A graded symbol is already exact ("HG=F", or "HG" for the insurer); older
      // rows only have the letters as written.
      return call.gradedSymbol && id.ins ? on === id.ins.priced : isSame(id, on);
    })
    .sort((a, b) => (a.call.calledAt < b.call.calledAt ? -1 : a.call.calledAt > b.call.calledAt ? 1 : 0));
  const out: (PastCall & { latest: string })[] = [];
  for (const scored of mine) {
    const { call, ungraded } = scored;
    const prev = out[out.length - 1];
    const same = ungraded?.reason === "repeat"
      ? out.filter((p) => p.call.calledAt === ungraded.of).pop()
      : ungraded && prev && verbOf(prev.call.action) === verbOf(call.action) && daysBetween(prev.latest, call.calledAt) <= SAME_CALL_DAYS ? prev : undefined;
    if (same) { same.repeats++; same.latest = call.calledAt; }
    else out.push({ call, scored, repeats: 0, latest: call.calledAt });
  }
  return out.reverse();
}

export interface CallOutcome { move: number | null; bench: number | null; result: string }

/** A move since `date`, from real closes. Null when no session has closed since. */
function since(series: PriceSeries | null, date: string): number | null {
  if (!series) return null;
  const at = closeAt(series.points, date);
  const last = series.points[series.points.length - 1];
  if (!at || !last || (at.d === last.d && !series.live)) return null;
  return movePct(at.c, series.last);
}

/**
 * How a call has gone. A graded call shows the record's own figures and words,
 * so this page and the Record can't disagree; one too new to grade shows the
 * move so far next to the S&P 500 over the same days.
 */
export function outcome(p: PastCall, series: PriceSeries | null, spy: PriceSeries | null, today: string): CallOutcome {
  const { call } = p;
  const result = resultText(p.scored, today);
  if (call.actualPct != null) return { move: call.actualPct, bench: call.benchPct, result };
  const move = since(series, call.calledAt);
  return { move, bench: move == null ? null : since(spy, call.calledAt), result };
}

export const shortDate = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

/**
 * Vertical rules for the chart, newest first: when today's idea was flagged, and
 * each call before that. Marks closer together than `gap` sessions would print
 * over each other, so the older one is left to the table under the chart.
 */
export function chartMarks({ calls, idea, points, gap }: {
  /** Newest first, as `callsFor` returns them. */
  calls: PastCall[];
  idea: Idea | null;
  points: SeriesPoint[];
  gap: number;
}): ChartMark[] {
  const first = points[0]?.d;
  if (!first) return [];
  const starts = calls.map(({ call }) => ({ date: call.calledAt, label: `${verbOf(call.action)} ${shortDate(call.calledAt)}` }));
  const flagged = idea && idea.status !== "new" && idea.firstFlagged ? idea.firstFlagged : null;
  // Calls filed on or after the flag are this same idea.
  const events = flagged
    ? [{ date: flagged, label: `Flagged ${shortDate(flagged)}` }, ...starts.filter((e) => e.date < flagged)]
    : starts;

  const at = (d: string) => { let i = -1; while (i + 1 < points.length && points[i + 1].d <= d) i++; return i; };
  const out: ChartMark[] = [];
  let lastAt = Infinity;
  for (const e of events) {
    if (e.date < first) break;
    const i = at(e.date);
    // Nothing has closed since: there is no "since then" to look at yet.
    if (i >= points.length - 1 || lastAt - i < gap) continue;
    out.push(e);
    lastAt = i;
  }
  return out;
}

// ---------------------------------------------------------------- look up

export interface Known { symbol: string; cls: string; name: string; from: string }

export interface Option {
  id: string;
  /** Opens this. */
  symbol: string;
  cls: string;
  title: string;
  /** Symbol and kind, in words. */
  sub: string;
  priceKey: string;
  /** Only the typed text, read as a ticker: nothing says it is one. */
  guess?: boolean;
}

function toOption(symbol: string, cls: string, name: string | null, from: string | null): Option {
  const id = identify(symbol, [{ cls, sure: true }]);
  const title = name || id.title;
  return {
    id: id.ins?.priced ?? symbolKey(symbol), symbol, cls, title, priceKey: id.priceKey,
    sub: [tagFor(id, title), id.word, from ?? ""].filter(Boolean).join(" · "),
  };
}

/**
 * What the typed text itself names. Letters that mean two things give two
 * options, which is the only time anyone has to think about asset class.
 */
export function readQuery(raw: string): Option[] {
  const q = raw.trim();
  if (!q) return [];
  const { sym, cls } = splitSymCls(q);
  const hinted = sym !== q.toUpperCase().replace(/\s+/g, " ");
  if (hinted) return [toOption(sym, cls, null, null)];
  const id = identify(q.toUpperCase());
  const plain = resolveInstrument(q) ?? id.ins;
  const own = toOption(plain && plain.kind !== "equity" && plain.kind !== "etf" ? plain.priced : q.toUpperCase(), plain ? CLASS_OF[plain.kind] : cls, null, null);
  const alt = id.other;
  return alt ? [own, toOption(alt.symbol, alt.cls, null, null)] : [own];
}

/**
 * Options for what's typed so far, best first: a name you have that starts this
 * way, then the company it names or the text as a symbol, then looser matches.
 */
export function lookUp(raw: string, known: Known[], companies: Company[] = [], max = 7): Option[] {
  const q = raw.trim().toLowerCase();
  if (!q) return [];
  const k = symbolKey(raw).toLowerCase();
  const sure: Option[] = [], loose: Option[] = [];
  for (const n of known) {
    const sym = symbolKey(n.symbol).toLowerCase();
    const name = n.name.toLowerCase();
    const opt = toOption(n.symbol, n.cls, n.name && symbolKey(n.name) !== symbolKey(n.symbol) ? n.name : null, n.from);
    if (sym === k || (q.length > 1 && name.startsWith(q))) sure.push(opt);
    else if (sym.startsWith(k) || name.split(/\s+/).some((w) => w.startsWith(q))) loose.push(opt);
  }
  const listed = companies.map((c) => toOption(c.symbol, STOCK, c.name, null));
  // The typed text as a ticker: a listed one gets its company's name.
  const typed = readQuery(raw).map((o) => listed.find((c) => c.id === o.id) ?? (o.cls === STOCK ? { ...o, guess: true } : o));
  const lead = typed.every((o) => o.guess) && namesLead(companies, raw);
  const seen = new Set<string>();
  return [...sure, ...(lead ? [...listed, ...typed] : [...typed, ...listed]), ...loose].filter((o) => !seen.has(o.id) && !!seen.add(o.id)).slice(0, max);
}
