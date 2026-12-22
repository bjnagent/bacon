// Presentation rules for the full analysis: pure, so they're tested without
// rendering. The stored format (===FUNDAMENTAL===, "constructive") is a contract
// with the prompt and the database; these maps are the only place it is turned
// into words a member reads.

import { LENSES, type LensKey, type StanceKey } from "@/lib/lenses";
import { toPoints, type Briefing, type LensSection } from "@/lib/parsers";
import type { Feature } from "@/lib/plans";
import { closeAt, movePct, type PriceSeries } from "@/lib/marketTypes";
import type { AnalysisListItem, Call, ExtraKey, GapCode, LeanKey } from "@/lib/analysisStore";

// ---------------------------------------------------------------- the eight reads

export const READ: Record<LensKey, { name: string; about: string }> = {
  FUNDAMENTAL: { name: "The business", about: "What it earns, what it owes and what protects it." },
  VALUATION: { name: "The price tag", about: "Whether the price already assumes the growth." },
  TECHNICAL: { name: "The chart", about: "Direction, strength and trading volume." },
  HEALTH: { name: "Trend health", about: "Where the price sits against its own averages." },
  FACTOR: { name: "Style", about: "What kind of holding it is, and whether that kind is in favor." },
  MACRO: { name: "The economy", about: "Interest rates, policy and rules that touch it." },
  SIGNALS: { name: "Big money", about: "What insiders and large funds are doing." },
  RISK: { name: "What could go wrong", about: "What would break the case, and how much to risk on it." },
};

export const STANCE_WORD: Record<StanceKey, string> = {
  constructive: "Positive", mixed: "Mixed", cautious: "Cautious", "limited-data": "Not enough data",
};

export const LEAN_WORD: Record<LeanKey, string> = {
  constructive: "Mostly positive", "tilts-constructive": "Leans positive", mixed: "Mixed", "tilts-cautious": "Leans cautious", cautious: "Mostly cautious",
};

/** "Buy", or how the reads leaned when there was no plain call. */
export const verdictWord = (it: Pick<AnalysisListItem, "call" | "lean">): string => it.call ?? (it.lean ? LEAN_WORD[it.lean] : "No verdict");

/** Stances so far. Mid-stream, a read that hasn't finished is absent (not "mixed"). */
export function stancesSoFar(b: Briefing | null, done: boolean): Partial<Record<LensKey, StanceKey>> {
  const out: Partial<Record<LensKey, StanceKey>> = {};
  for (const l of LENSES) {
    const st = b?.lenses[l.key]?.stance;
    if (st) out[l.key] = st;
    else if (done) out[l.key] = "limited-data";
  }
  return out;
}

/** "3 positive, 3 mixed, 2 cautious" */
export function countStances(stances: Partial<Record<LensKey, StanceKey>>): string {
  const order: StanceKey[] = ["constructive", "mixed", "cautious", "limited-data"];
  return order
    .map((k) => [k, Object.values(stances).filter((s) => s === k).length] as const)
    .filter(([, n]) => n)
    .map(([k, n]) => (k === "limited-data" ? `${n} without enough data` : `${n} ${STANCE_WORD[k].toLowerCase()}`))
    .join(", ");
}

const ABBREV = /(?:\b(?:est|vs|approx|inc|corp|co|no|ltd|e\.g|i\.e|u\.s|u\.k|st|dr|mr|ms)|\b[A-Z])\.$/i;

/** The first sentence, for a one-line row. Decimals and "vs." don't end one. */
export function gist(body: string): string {
  const text = toPoints(body).join(" ");
  const re = /[.!?](?=\s+["“(]?[A-Z0-9$])/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const head = text.slice(0, m.index + 1);
    if (!ABBREV.test(head)) return head;
  }
  return text;
}

/** Body paragraphs with the section's own framing removed. */
export const paragraphs = (s: LensSection): string[] => toPoints(s.body);

// ---------------------------------------------------------------- while it runs

export type ReadState = "waiting" | "writing" | "done";

export interface Progress {
  state: Record<LensKey, ReadState>;
  /** The read being written now. */
  now: LensKey | null;
  done: number;
  /** What is happening, from what has actually arrived. */
  stage: string;
}

/**
 * Where a run is, read off the text itself. Sections arrive in a fixed order and
 * a section is finished when the next one starts, so nothing here is a guess at
 * a percentage: a row turns when its words are in.
 */
export function progressOf(body: string, started: boolean, streaming: boolean): Progress {
  const seen = [...body.matchAll(/===\s*([A-Z]+)\s*===/g)].map((m) => m[1]);
  const last = seen[seen.length - 1] ?? null;
  const state = {} as Record<LensKey, ReadState>;
  let now: LensKey | null = null;
  for (const l of LENSES) {
    if (!seen.includes(l.key)) state[l.key] = "waiting";
    else if (streaming && l.key === last) { state[l.key] = "writing"; now = l.key; }
    else state[l.key] = "done";
  }
  const stage = !started ? "Gathering prices, filings and economic data"
    : !last ? "Searching the web for what’s new"
    : last === "SUMMARY" ? "Summing up the picture"
    : now ? `Writing: ${READ[now].name.toLowerCase()}`
    : "Weighing the eight reads";
  return { state, now, done: Object.values(state).filter((s) => s === "done").length, stage };
}

/** Drop a half-arrived "===MACR" from the end, so it never flashes up as prose. */
export const trimPartial = (body: string): string =>
  /===\s*[A-Z]+\s*===\s*$/.test(body) ? body : body.replace(/(^|\n)=+[ \t]*[A-Z]*[ \t]*=*[ \t]*$/, "$1");

/** Text of a read still being written, without a half-arrived stance tag or "Verify" label. */
export const liveText = (body: string): string =>
  body.replace(/^\s*\[[^\]]*$/, "").replace(/\n\s*V(?:e(?:r(?:i(?:fy?)?)?)?)?$/i, "").trim();

/** "8s", "1:05" */
export function clockOf(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ---------------------------------------------------------------- the verdict

const stripMd = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/^[*_\s]+|[*_\s]+$/g, "");

export interface VerdictParts {
  call: Call | null;
  /** The first line as written, for when it isn't a plain Buy/Hold/Sell. */
  headline: string;
  conviction: number | null;
  /** "12-mo estimates: …", "Entry thinking: …", "Wrong if: …" */
  details: { label: string; value: string }[];
  /** Lines that aren't label: value. */
  notes: string[];
}

export function verdictParts(verdict: string | null | undefined): VerdictParts {
  const lines = String(verdict ?? "").split("\n").map((l) => stripMd(l.trim())).filter(Boolean);
  const headline = lines[0] ?? "";
  const lower = headline.toLowerCase();
  const call: Call | null = lower.startsWith("buy") ? "Buy" : lower.startsWith("sell") ? "Sell" : lower.startsWith("hold") ? "Hold" : null;
  const c = Number(String(verdict ?? "").match(/conviction\s*(\d)\s*\/\s*5/i)?.[1]);
  const details: VerdictParts["details"] = [];
  const notes: string[] = [];
  for (const line of lines.slice(1)) {
    const m = line.match(/^([A-Za-z0-9][^:]{1,32}):\s*(.+)$/);
    if (m) details.push({ label: m[1].trim(), value: m[2].trim() });
    else notes.push(line);
  }
  return { call, headline, conviction: c >= 1 && c <= 5 ? c : null, details, notes };
}

const CONVICTION = ["", "very low", "low", "medium", "high", "very high"];

/** "Buy, with high conviction" */
export function verdictSentence(v: VerdictParts): string {
  if (!v.call) return v.headline || "No call this time";
  return v.conviction ? `${v.call}, with ${CONVICTION[v.conviction]} conviction` : v.call;
}

/** Labels the prompt writes, in plain words. Anything else is shown as written. */
export function detailLabel(label: string): string {
  const k = label.toLowerCase();
  if (/^12.?mo/.test(k)) return "In 12 months";
  if (k.startsWith("entry")) return "Getting in";
  return label;
}
export const isEstimate = (label: string): boolean => /^12.?mo/i.test(label);

export interface Estimate { key: "bear" | "base" | "bull"; name: string; text: string; level: number }
export interface Estimates { points: Estimate[]; why: string }

const CASE_NAME = { bear: "If it goes badly", base: "Most likely", bull: "If it goes well" } as const;

/**
 * The three 12-month cases as price levels, so they can be drawn against the
 * price now. A percentage is measured from the close on the day it was written.
 * Null when any case is missing, unreadable or out of order: the sentence is
 * then shown as written, never tidied into a number it didn't say.
 */
export function parseEstimates(value: string, series: PriceSeries | null, writtenOn: string | null | undefined): Estimates | null {
  if (!series) return null;
  const cut = value.search(/\s[—–]\s/);
  const head = cut < 0 ? value : value.slice(0, cut);
  const why = cut < 0 ? "" : value.slice(cut).replace(/^\s*[—–]\s*/, "").trim();
  const from = writtenOn ? closeAt(series.points, writtenOn.slice(0, 10))?.c ?? null : null;
  const points: Estimate[] = [];
  for (const m of head.matchAll(/\b(bear|base|bull)\b(.*?)(?=\b(?:bear|base|bull)\b|$)/gi)) {
    const key = m[1].toLowerCase() as Estimate["key"];
    const text = m[2].replace(/\bcase\b/i, "").replace(/\best(?:imate|\.)?(?=\W)/gi, "").replace(/^[\s:~≈(]+|[\s,;:|/·)]+$/g, "").replace(/\s+/g, " ").replace(/(^|\s)-(?=\d)/g, "$1−");
    const n = text.match(/^([-−+]?)\s*(\$?)([\d,]+(?:\.\d+)?)\s*(%?)$/);
    if (!n || points.some((p) => p.key === key)) return null;
    const size = Number(n[3].replace(/,/g, ""));
    const signed = n[1] && n[1] !== "+" ? -size : size;
    const level = n[4] ? (from == null ? null : from * (1 + signed / 100)) : n[1] ? null : size;
    if (level == null || !(level > 0)) return null;
    points.push({ key, name: CASE_NAME[key], text, level });
  }
  const by = (k: Estimate["key"]) => points.find((p) => p.key === k);
  const bear = by("bear"), base = by("base"), bull = by("bull");
  if (!bear || !base || !bull || !(bear.level < base.level && base.level < bull.level)) return null;
  // A level wildly off the price is a unit mix-up (a yen price for a dollar ADR), not a forecast.
  const off = movePct(series.last, bull.level);
  if (off == null || off > 900 || bull.level < series.last / 10) return null;
  return { points: [bear, base, bull], why };
}

// ---------------------------------------------------------------- lists

/** "1. Something" / "- Something" → "Something": the list renders its own markers. */
export function listPoints(text: string | null | undefined): string[] {
  return toPoints(String(text ?? "")).map((p) => p.replace(/^\d{1,2}[.)]\s+/, "").trim()).filter(Boolean);
}

/** "NAME (TICK) — 2nd degree — why" → lead "NAME (TICK)", rest "2nd degree — why". */
export function splitLead(point: string): { lead: string; rest: string } {
  const m = point.match(/^(.{2,80}?)\s+[—–-]\s+(.+)$/);
  return m ? { lead: stripMd(m[1]), rest: m[2] } : { lead: "", rest: point };
}

/** "Eaton (ETN)" → ETN. Only a parenthesised ticker counts; a bare word is a name. */
export function tickerIn(lead: string): string | null {
  return lead.match(/\(\s*(?:[A-Z]+:\s*)?\$?([A-Z]{1,5}(?:[.-][A-Z]{1,2})?)\s*\)/)?.[1] ?? null;
}

/** Model prose keeps its em dashes in storage; on screen a spaced dash becomes a comma. */
export const undash = (s: string): string => s.replace(/\s+[—–]\s+/g, ", ");

/** The analysis handed to chat, so "Ask" starts from what's on screen. */
export function chatNotes(b: Briefing | null): string | undefined {
  if (!b) return undefined;
  const leans = `Lens leans — ${LENSES.map((l) => `${l.name}: ${b.lenses[l.key]?.stance || "not returned"}`).join("; ")}`;
  return [b.SUMMARY && `Summary: ${b.SUMMARY}`, leans, b.VERDICT && `Verdict: ${b.VERDICT.split("\n")[0]}`, b.BOTTOMLINE && `Bottom line: ${b.BOTTOMLINE}`]
    .filter(Boolean).join("\n");
}

// ---------------------------------------------------------------- honesty

export const GAP_COPY: Record<GapCode, (query: string) => string> = {
  unmatched: (q) => `“${q}” didn’t match a listed symbol, so nothing here comes from that company’s own filings or price.`,
  no_price: () => "Bacon couldn’t get a current price or its averages.",
  no_fundamentals: () => "Bacon couldn’t get the company’s filed accounts.",
};

/** Labelled facts arrive as clause fragments ("build in parts…"): start each one like a sentence. */
export const cap = (text: string): string => text.trim().replace(/^[a-z]/, (c) => c.toUpperCase());

// ---------------------------------------------------------------- deep tools

export interface ToolInfo {
  key: ExtraKey;
  label: string;
  feature: Feature;
  /** The question it answers. */
  asks: string;
  /** While it runs. */
  working: string;
  /** How to read the result. */
  note: string;
}

export const TOOLS: ToolInfo[] = [
  {
    key: "debate", label: "Bull vs Bear", feature: "debate",
    asks: "Who has the better argument right now?",
    working: "Building the strongest case on each side",
    note: "A convincing argument isn’t a guarantee. Watch for what would flip it.",
  },
  {
    key: "personas", label: "Investor takes", feature: "personas",
    asks: "What would four kinds of investor do with it?",
    working: "Reading it the way four kinds of investor would",
    note: "These are investing styles, not the views of any real person.",
  },
  {
    key: "redteam", label: "Red team", feature: "redteam",
    asks: "What would make this lose money?",
    working: "Looking for ten ways this loses money",
    note: "This one argues the downside on purpose. Weigh it against the eight reads.",
  },
  {
    key: "chain", label: "Chain map", feature: "chain",
    asks: "Who else wins or loses if this is right?",
    working: "Following the suppliers, customers and rivals",
    note: "These names are a step removed. Look each one up before acting on it.",
  },
];

export const TOOL_BY_KEY = Object.fromEntries(TOOLS.map((t) => [t.key, t])) as Record<ExtraKey, ToolInfo>;
