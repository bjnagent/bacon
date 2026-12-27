// A stored brief → what the reader sees. Pure and client-safe (no server
// imports here or in anything it imports): GET /api/brief runs it on rows, the
// landing page runs it on an old one, and Today runs `previewBrief` on the text
// as it streams.
//
// It does two jobs. It cleans, because rows written before the parser learned
// to are still in the table and still shown. And it compares, because a brief
// on its own can't say what a returning reader wants to know first: what is new,
// what still stands, what changed, and what was let go.

import {
  clip, isCutOff, isFiller, isWhole, joinBrokenLines, nameKey, oneLine, shortName, splitAction, splitChecks, splitIntro, splitSignals, stripMarkers, stripNarration,
} from "./briefText";
import { resolveInstrument, type ResolvedInstrument } from "./instruments";
import type { BriefChanges, DailyBrief, DroppedIdea, Idea } from "./marketTypes";
import { parseOpportunities } from "./parsers";

/** How many earlier briefs are read to work out how long an idea has stood. */
export const HISTORY_BRIEFS = 15;

/**
 * A brief more than this many days before the next one says nothing about what
 * "still stands". Two weeks, the same window in which lib/recordStats treats a
 * repeated call as one call.
 */
const MAX_GAP_DAYS = 14;

/** One item as daily_briefs stores it. Everything is optional: this is old JSON. */
export interface StoredItem {
  name?: string | null; ticker?: string | null; cls?: string | null; horizon?: string | null;
  thesis?: string | null; signals?: string | null; checks?: string | null;
  action?: string | null; target?: string | null;
  entry?: string | null; stop?: string | null; size?: string | null;
}

/** The daily_briefs columns this reads. `items` and `kill_alert` are jsonb, so they are checked, not trusted. */
export interface BriefRow {
  id?: string | null;
  brief_date?: string | null;
  created_at?: string | null;
  intro?: string | null;
  caveat?: string | null;
  items?: unknown;
  kill_alert?: unknown;
}

/** Far more than a real brief holds. The rules here slow down sharply on long text, and one account's row must not hold up everyone's. */
const MAX_FIELD = 4000, MAX_ITEMS = 20;

const list = (v: unknown): Record<string, unknown>[] =>
  (Array.isArray(v) ? v : []).slice(0, MAX_ITEMS).filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").slice(0, MAX_FIELD);
/** A row's items with every field a string of sane length, or absent. */
const itemsOf = (row: BriefRow): StoredItem[] =>
  list(row.items).map((it) => Object.fromEntries(Object.entries(it).map(([k, v]) => [k, v == null ? null : str(v)])));
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const dateOf = (row: BriefRow): string => str(row.brief_date).slice(0, 10);

// ---------------------------------------------------------------- one idea

/**
 * The ticker to print and to act on. It is what the desk wrote, tidied, as long
 * as those letters ALONE still lead to the same instrument: a reader who taps
 * "Look up" on a copper idea must not land on Hamilton Insurance, so a bare
 * "HG" filed as a commodity prints as "HG=F".
 */
function displayTicker(written: string, ins: ResolvedInstrument | null): string {
  const raw = oneLine(written).replace(/^\$+/, "");
  if (!ins) return /^[A-Z0-9][A-Z0-9.^=/&, -]{0,17}$/.test(raw) ? raw : "";
  const upper = raw.toUpperCase();
  if (/^[A-Z0-9.^=/-]{1,12}$/.test(upper) && resolveInstrument(upper)?.priced === ins.priced) return upper;
  if (ins.kind === "equity" || ins.kind === "etf") return ins.label;
  const fx = ins.kind === "fx" ? ins.priced.match(/^([A-Z]{3})([A-Z]{3})?=X$/) : null;
  if (fx) return fx[2] ? `${fx[1]}/${fx[2]}` : `USD/${fx[1]}`;
  return ins.priced;
}

interface Parsed extends Omit<Idea, "id" | "status" | "firstFlagged" | "run" | "prevVerb"> { key: string }

/** What makes two ideas "the same one": the instrument, or failing that the name. */
const keyOf = (symbol: string | null, name: string): string => (symbol ? symbol : `name:${nameKey(name)}`);

/** "market — no current price was in the provided signals" → "market": what follows is the desk's note to itself. */
const ownNotesOff = (s: string): string => s.replace(/\s*[—–;-]\s+(?:no (?:current|live) price\b|[^—–;]*\b(?:provided signals|signals above|before execution|execution basis)\b).*$/i, "").trim();

function toIdea(it: StoredItem & { confirm?: string; kill?: string }, levels: boolean): Parsed {
  // "Crude oil long via tanker-risk premium" with no ticker is still crude oil.
  const ins = resolveInstrument(it.ticker, it.name, it.cls) ?? (/commod|crypto|fx|currenc/i.test(str(it.cls)) ? resolveInstrument(null, shortName(it.name), it.cls) : null);
  const checks = splitChecks(it.checks);
  const { verb, hook } = splitAction(it.action);
  const name = shortName(it.name, ins);
  const symbol = ins?.priced ?? null;
  return {
    key: keyOf(symbol, name),
    name, symbol, ticker: displayTicker(str(it.ticker), ins),
    cls: oneLine(str(it.cls)), horizon: oneLine(str(it.horizon)),
    verb, hook, thesis: stripNarration(oneLine(str(it.thesis))), signals: splitSignals(it.signals),
    target: oneLine(str(it.target)),
    confirm: oneLine(it.confirm ?? checks.confirm), kill: oneLine(it.kill ?? checks.kill),
    ...(levels && it.entry ? { entry: ownNotesOff(oneLine(it.entry)) } : {}),
    ...(levels && it.stop ? { stop: oneLine(it.stop) } : {}),
    ...(levels && it.size ? { size: oneLine(it.size) } : {}),
  };
}

const whole = (it: StoredItem) => {
  const { confirm, kill } = splitChecks(it.checks);
  return { name: str(it.name), thesis: str(it.thesis), action: str(it.action), confirm, kill };
};

/** A row's readable ideas: finished ones only, each instrument once. */
function ideasOf(row: BriefRow, levels: boolean): Parsed[] {
  const stored = itemsOf(row);
  const last = stored[stored.length - 1];
  // The same test the parser applies to fresh output: no caveat after the last
  // item means the text ran out, and the item is only as good as its kill line.
  const cut = !!last && !str(row.caveat).trim() && !!str(row.intro).trim() && isCutOff(whole(last));
  const seen = new Set<string>();
  return (cut ? stored.slice(0, -1) : stored)
    .filter((it) => { const w = whole(it); return isWhole(w) && !isFiller(w); })
    .map((it) => toIdea(it, levels))
    .filter((o) => !seen.has(o.key) && !!seen.add(o.key));
}

/** An earlier brief as key → what it said. Looser than `ideasOf`: a cut-off item was still flagged. */
function mentions(row: BriefRow): Map<string, { name: string; ticker: string; symbol: string | null; verb: string }> {
  const out = new Map<string, { name: string; ticker: string; symbol: string | null; verb: string }>();
  for (const it of itemsOf(row)) {
    if (!str(it.name).trim() || isFiller(whole(it))) continue;
    const o = toIdea(it, false);
    if (!out.has(o.key)) out.set(o.key, { name: o.name, ticker: o.ticker, symbol: o.symbol, verb: o.verb });
  }
  return out;
}

// ---------------------------------------------------------------- the brief

function killsOf(rows: BriefRow[]): BriefChanges["killed"] {
  const out: BriefChanges["killed"] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const items = itemsOf(row);
    for (const k of list((row.kill_alert as { items?: unknown } | null | undefined)?.items)) {
      const written = str(k.ticker), why = clip(stripNarration(oneLine(str(k.why))), 220);
      if (!why) continue;
      // The alert carries only a ticker; the idea it came from knows the class.
      const from = items.find((it) => str(it.ticker).trim().toUpperCase() === written.trim().toUpperCase() || str(it.name) === str(k.name));
      const ins = resolveInstrument(from ? str(from.ticker) : written, str(k.name) || str(from?.name), str(from?.cls));
      const name = shortName(str(k.name) || str(from?.name) || written, ins);
      const key = keyOf(ins?.priced ?? null, name);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ticker: displayTicker(from ? str(from.ticker) : written, ins) || name, symbol: ins?.priced ?? null, why });
    }
  }
  return out;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * One stored brief, cleaned and compared with the ones before it.
 *
 * `previous` is any set of rows from the SAME account; order doesn't matter and
 * this brief's own date is ignored. `levels: false` strips entry / stop / size,
 * which must never leave the account they were written for.
 */
export function toDailyBrief(row: BriefRow, previous: BriefRow[] = [], opts: { levels?: boolean } = {}): DailyBrief {
  const briefDate = dateOf(row) || null;
  const before: BriefRow[] = [];
  const earlier = previous.filter((r) => dateOf(r) && (!briefDate || dateOf(r) < briefDate)).sort((a, b) => (dateOf(a) < dateOf(b) ? 1 : -1));
  for (const r of earlier.slice(0, HISTORY_BRIEFS)) {
    const after = before.length ? dateOf(before[before.length - 1]) : briefDate;
    if (after && daysBetween(dateOf(r), after) > MAX_GAP_DAYS) break;
    before.push(r);
  }
  const past = before.map((r) => ({ date: dateOf(r), said: mentions(r) }));

  /** The unbroken run of briefs carrying this idea, counting back from past[from]. */
  const runFrom = (key: string, from: number) => {
    let n = 0, first = "";
    for (let i = from; i < past.length && past[i].said.has(key); i++) { n++; first = past[i].date; }
    return { n, first };
  };

  const ideas = ideasOf(row, opts.levels !== false);
  const items = ideas.map(({ key, ...o }): Idea => {
    const { n, first } = runFrom(key, 0);
    const prevVerb = n ? past[0].said.get(key)!.verb : "";
    const changed = !!prevVerb && !!o.verb && prevVerb.toLowerCase() !== o.verb.toLowerCase();
    return {
      id: [briefDate ?? str(row.id), slug(key)].filter(Boolean).join("-"), ...o,
      status: !n ? "new" : changed ? "changed" : "standing",
      firstFlagged: first || briefDate || "", run: n + 1,
      ...(changed ? { prevVerb } : {}),
    };
  });

  let changes: BriefChanges | null = null;
  // An idea can go wrong in someone's very first brief, with nothing to compare it to.
  const killed = killsOf(before.length ? [row, before[0]] : [row]);
  if (past.length || killed.length) {
    const now = new Set(ideas.map((o) => o.key));
    const dropped = [...(past[0]?.said ?? [])].filter(([key]) => !now.has(key))
      .map(([key, o]): DroppedIdea => ({ ...o, firstFlagged: runFrom(key, 0).first }));
    changes = {
      since: past[0]?.date ?? null,
      newCount: items.filter((i) => i.status === "new").length,
      standingCount: items.filter((i) => i.status === "standing").length,
      dropped, killed,
    };
  }

  const { headline, read } = splitIntro(str(row.intro));
  return {
    id: row.id ?? null, briefDate, generatedAt: row.created_at ?? null,
    headline, read, caveat: stripNarration(oneLine(str(row.caveat))) || null,
    items, changes,
  };
}

/** The brief an account without one has. */
export const emptyBrief = (): DailyBrief => ({ id: null, briefDate: null, generatedAt: null, headline: null, read: null, caveat: null, items: [], changes: null });

/**
 * The brief as far as it has been written. Null until there is something to
 * show. The last item is included while it is still being written, so its later
 * fields may be empty; nothing here has been compared with yesterday yet, so
 * every idea reads as new until the saved brief replaces this one.
 */
export function previewBrief(text: string): DailyBrief | null {
  const b = parseOpportunities(text, { partial: true });
  if (!b.headline && !b.read && !b.items.length) return null;
  const items = b.items.map((it, i): Idea => {
    const { key, ...o } = toIdea({ ...it, signals: joinBrokenLines(stripMarkers(it.signals)) }, true);
    void key;
    return { id: `stream-${i}`, ...o, status: "new", firstFlagged: "", run: 1 };
  });
  return { ...emptyBrief(), headline: b.headline, read: b.read, caveat: b.caveat, items };
}

/** What to price, track or look an idea up by: its instrument, else what was written, else its name. */
export const ideaSymbol = (idea: Pick<Idea, "symbol" | "ticker" | "name">): string => idea.symbol || idea.ticker || idea.name;
