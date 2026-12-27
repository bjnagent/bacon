// "Wrong if Brent closes below $80" is a question about a number we hold, so it
// is answered from the closes, never by a model reading the web.

import type { StoredBriefItem } from "@/lib/brief";
import { splitChecks } from "@/lib/briefText";
import { resolveInstrument } from "@/lib/instruments";
import type { DailySeries } from "@/lib/market";
import { dayLabel } from "@/lib/marketClock";
import type { WatchedIdea } from "./killWatch";

export interface PriceTest { symbol: string; whose: string; below: boolean; level: number }
export interface PriceKill {
  tests: PriceTest[];
  /** The condition is nothing but these closes, so there is nothing left to look up. */
  whole: boolean;
}

/** `whose` · a word for a price moving · above or below · a level, and nothing after it but "again" or "a barrel". */
const CLAUSE = /^(.*?)\s*\b(?:clos(?:e|es|ed|ing)|fall(?:s|ing)?|fell|drop(?:s|ped|ping)?|slip(?:s|ped|ping)?|slid(?:es|ing)?|sinks?|break(?:s|ing)?|trad(?:es|ing)|ris(?:es|ing)|rose|climb(?:s|ing)?|mov(?:es|ing))\b(?:\s+(?:back|down|up|out|again|decisively))*\s+(below|under|above|over|past)\s+(?:about |around |~\s?)?(?:US)?\$?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?![\d%]|\.\d|\s*(?:%|percent|points?|bps|[kmb]n?\b|thousand|million|billion|trillion))(.*)$/i;
/** What may follow the level without changing the question. "For two weeks", "by March" or "while yields rise" may not. */
const HARMLESS_TAIL = /^(?:\s*(?:again|a share|per share|a barrel|per barrel|an ounce|per ounce|(?:would|which would) .*))?\s*\.?$/i;
/** "The shares", "price", "it", or nothing at all: the idea's own instrument. */
const ITSELF = /^(?:(?:the|its|a|any|daily|share|stock|spot)\s+)*(?:it|stock|shares?|price|etf|fund|close)?$/i;
/** After an "or", these point back at whatever came before it: "Crude stalls or falls below $60". */
const POINTS_BACK = /^(?:(?:the|its)\s+)?(?:it|price)?$/i;

const whoseOf = (whose: string, idea: Pick<StoredBriefItem, "name" | "ticker" | "cls">, first: boolean): Pick<PriceTest, "symbol" | "whose"> | null => {
  if (!first && POINTS_BACK.test(whose.trim())) return null;
  const s = whose.replace(/^\s*(?:if\s+)?(?:(?:a|an|the|spot|daily)(?:\s+|$))*/i, "").replace(/['’]s?\s*$/, "").trim();
  const own = ITSELF.test(s) || [idea.name, idea.ticker].some((x) => x.trim().toLowerCase() === s.toLowerCase());
  const symbol = (own ? resolveInstrument(idea.ticker, idea.name, idea.cls) : resolveInstrument(null, s))?.priced;
  // Silver held through SLV: "silver below $65" is the metal, and a bare "close below $65" could be either.
  if (own && s.toLowerCase() !== idea.ticker.trim().toLowerCase() && !/\b(?:stock|shares?|etf|fund)$/i.test(s)) {
    const named = resolveInstrument(null, idea.name)?.priced;
    if (named && named !== symbol) return null;
  }
  return symbol ? { symbol, whose: own ? idea.name : s[0].toUpperCase() + s.slice(1) } : null;
};

/** The closes a "wrong if" names, or null when it names none we can be sure of. */
export function priceKill(idea: Pick<StoredBriefItem, "name" | "ticker" | "cls">, kill: string): PriceKill | null {
  const parts = kill.replace(/\s+/g, " ").trim().split(/[,;]?\s+or\s+/i);
  const tests = parts.map((p, i): PriceTest | null => {
    const m = CLAUSE.exec(p.trim());
    if (!m || !HARMLESS_TAIL.test(m[4])) return null;
    const whose = whoseOf(m[1], idea, i === 0), level = Number(m[3].replace(/,/g, ""));
    return whose && level > 0 ? { ...whose, below: /below|under/i.test(m[2]), level } : null;
  });
  const found = tests.filter((t): t is PriceTest => !!t);
  return found.length ? { tests: found, whole: found.length === parts.length } : null;
}

export type PriceAnswer = { broke: true; date: string; close: number } | { broke: false } | null;

/**
 * Has it closed past the level since the idea was written? Null when the closes
 * can't say: none yet, a level already passed on the day it was written, or one
 * so far off that it must be in another unit ("$12,000 a tonne").
 */
export function closedPast(test: PriceTest, series: DailySeries | null | undefined, writtenOn: string): PriceAnswer {
  const bars = series?.bars ?? [], past = (close: number) => (test.below ? close < test.level : close > test.level);
  const before = bars.find((b) => b.date < writtenOn), since = bars.filter((b) => b.date >= writtenOn);
  if (!before || !since.length || past(before.close)) return null;
  const ratio = test.level / before.close;
  if (ratio < 0.4 || ratio > 2.5) return null;
  const hit = [...since].reverse().find((b) => past(b.close));   // bars are newest first; the first close past it is the news
  return hit ? { broke: true, date: hit.date, close: hit.close } : { broke: false };
}

const money = (symbol: string, n: number) =>
  `${/^[A-Z-]+(?:=F)?$/.test(symbol) ? "$" : ""}${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: n < 10 ? 4 : 2 })}`;

export interface CloseCheck {
  broken: { idea: WatchedIdea; why: string }[];
  /** What still has to be looked up, with what the closes already settled about it. */
  ask: { idea: WatchedIdea; known: string }[];
}

/** The symbols `checkCloses` will want. */
export const symbolsIn = (ideas: WatchedIdea[]): string[] =>
  [...new Set(ideas.flatMap((idea) => priceKill(idea, splitChecks(idea.checks).kill)?.tests.map((t) => t.symbol) ?? []))];

/** Settle what the closes can settle. Everything else is still a question. */
export function checkCloses(ideas: WatchedIdea[], series: Map<string, DailySeries>): CloseCheck {
  const out: CloseCheck = { broken: [], ask: [] };
  for (const idea of ideas) {
    const price = priceKill(idea, splitChecks(idea.checks).kill);
    const answers = (price?.tests ?? []).map((test) => ({ test, answer: closedPast(test, series.get(test.symbol), idea.brief.brief_date) }));
    const hit = answers.find((a) => a.answer?.broke);
    if (hit?.answer?.broke) {
      const { test, answer } = hit;
      const why = `${test.whose} closed at ${money(test.symbol, answer.close)} on ${dayLabel(answer.date).replace(/^\w+, /, "")}, ${test.below ? "below" : "above"} the ${money(test.symbol, test.level)} that would prove this wrong.`;
      out.broken.push({ idea, why });
    } else if (!price?.whole || answers.some((a) => !a.answer)) {
      const stands = answers.filter((a) => a.answer).map(({ test }) => `${test.whose} has not closed ${test.below ? "below" : "above"} ${money(test.symbol, test.level)}`);
      out.ask.push({ idea, known: stands.length ? ` (checked against real closes: ${stands.join("; ")})` : "" });
    }
  }
  return out;
}
