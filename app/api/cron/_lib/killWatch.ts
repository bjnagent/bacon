// The pure half of the nightly kill-condition watch: which ideas to ask about,
// and which of the model's answers to believe.

import type { StoredBriefItem } from "@/lib/brief";
import { nameKey } from "@/lib/briefText";
import { resolveInstrument } from "@/lib/instruments";
import type { KillAlertItem } from "@/lib/parsers";
import { alertOn } from "@/lib/standing";

/** The most ideas one member's check asks about: one question has to stay answerable. */
const MAX_IDEAS = 12;

export interface WatchedBrief { id: string; brief_date: string; items: unknown; kill_alert: unknown }
export interface WatchedIdea extends StoredBriefItem { symbol: string | null; brief: WatchedBrief }
export interface OpenCall { instrument: string; graded_symbol?: string | null }

/** What an idea goes by: its ticker, or its name when it has none. lib/calls files calls under the same thing. */
export const ideaLabel = (o: Pick<StoredBriefItem, "ticker" | "name">): string => (o.ticker && o.ticker !== "—" ? o.ticker : o.name);

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/**
 * The distinct ideas to check, newest first. `briefs` are newest first too.
 *
 * An idea doesn't stop mattering when the next brief leaves it out: the member
 * may have acted on it, and its call is still running. So everything in the
 * latest brief is checked, and anything older whose call is open, until the
 * member has been told it broke.
 */
export function ideasToWatch(briefs: WatchedBrief[], open: OpenCall[]): WatchedIdea[] {
  const seen = new Set<string>(), out: WatchedIdea[] = [];
  for (const brief of briefs) for (const item of (Array.isArray(brief.items) ? brief.items : []) as (StoredBriefItem | null)[]) {
    if (!item?.name) continue;
    const idea: WatchedIdea = { ...item, symbol: resolveInstrument(item.ticker, item.name, item.cls)?.priced ?? null, brief };
    const key = idea.symbol ?? nameKey(idea.name);
    if (seen.has(key)) continue;
    seen.add(key);   // the newest mention speaks for the idea, also when it says the idea is over
    if (!/kill:/i.test(idea.checks ?? "") || idea.verdict === "invalidated" || idea.verdict === "played-out") continue;
    const isOpen = () => open.some((c) => (!!idea.symbol && c.graded_symbol === idea.symbol) || same(c.instrument, ideaLabel(idea).slice(0, 60)));
    if (brief !== briefs[0] && (!isOpen() || alertOn(brief, idea))) continue;
    out.push(idea);
  }
  return out.slice(0, MAX_IDEAS);
}

/** The form filled in for an idea that still stands. Kept narrow: "No deal was reached" and "No. 2 mill shut" are news. */
const STILL_STANDS = [
  /^(?:none|no|n\/a|(?:still )?intact)\s*(?:$|[,;:—–]|\.(?!\s*\d)|\s-\s)/i,
  /^(?:no(?:ne)?|nothing)\s+(?:of the\s+)?(?:kill|conditions?|triggers?|triggered|identified|found)\b/i,
  /^no\s+(?:\w+\s+)?(?:evidence|indications?|signs?|news|reports?|changes?)\b(?!.*\d)/i,   // a real event comes with its date
  /(?:^|\b(?:is|was|were|has|have|conditions?)\s+)not\s+(?:yet\s+|been\s+)*triggered\b/i,
  /\bkill conditions?\s+(?:(?:is|was|were|has|have)\s+)?not\s+(?:yet\s+|been\s+)*(?:met|occurred|happened)\b/i,
  /\b(?:idea|thesis|condition)\s+(?:is|remains?)\s+(?:still\s+)?intact\b/i,
];

/** "2. Cameco (CCJ)" → itself, "Cameco" and "CCJ". */
const spellings = (written: string): string[] => {
  const s = written.replace(/^\s*\d+[.)]\s+/, "");
  return [s, s.replace(/\([^)]*\)/g, " "), ...[...s.matchAll(/\(([^)]*)\)/g)].map((m) => m[1])].filter((x) => x.trim());
};

/**
 * The ideas the reply says are broken, and why. An answer has to name one of the
 * ideas asked about, not resemble one: "C" inside "CAT" once filed Citigroup's
 * news under Caterpillar, and a block about "None" went out as an alert.
 */
export function brokenIdeas(alerts: KillAlertItem[], ideas: WatchedIdea[]): { idea: WatchedIdea; why: string }[] {
  const out = new Map<WatchedIdea, string>();
  for (const { ticker, why } of alerts) {
    if (STILL_STANDS.some((r) => r.test(why))) continue;
    const said = spellings(ticker);
    const idea = ideas.find((o) => said.some((s) => same(s, ideaLabel(o)) || (!!nameKey(s) && nameKey(s) === nameKey(o.name))))
      ?? ideas.find((o) => !!o.symbol && said.some((s) => resolveInstrument(s, null, o.cls)?.priced === o.symbol));
    if (idea && !out.has(idea)) out.set(idea, why);
  }
  return [...out].map(([idea, why]) => ({ idea, why }));
}
