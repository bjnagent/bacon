// Cleaning the desk's prose. Pure and client-safe: the parser runs these on the
// way in, lib/briefView runs the same ones on rows stored before they existed,
// and the streaming preview runs them in the browser.
//
// Each rule here answers a defect measured in production: 17% of briefs opened
// with the model talking to itself ("I'll run a few targeted searches…"), a
// fifth of signal lists had line breaks in the middle of sentences (web-search
// citations split the text into blocks), and the average idea NAME was 51
// characters ("Copper producers (exposure to the 9.65% copper drop)").

import { resolveInstrument, type ResolvedInstrument } from "./instruments";

// ---------------------------------------------------------------- basics

/**
 * Citation tags, zero-width characters, stray ===MARKERS=== and @@TAGS@@.
 *
 * Runs on stored text of any length, so no pattern here may try the same
 * stretch twice: each space or tag is read once, however many there are.
 */
export function stripMarkers(s: string): string {
  const out = (s ?? "")
    .replace(/<\/?cite[^<>]*>/gi, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/===\s*[A-Z][A-Z ]*===/g, "\n")
    .replace(/@@\s*[A-Z]+\s*@@/g, "\n");
  const end = out.trimEnd();
  return end.endsWith("===") ? end.slice(0, -3).trimEnd() : out;
}

const LIST_MARK = /^\s*(?:[-•*▪]\s+|\(\d{1,2}\)\s*|\d{1,2}[.)]\s+)/;
const ENDS_SENTENCE = /[.!?:;|]["”’')\]]*$/;
const STARTS_SENTENCE = /^["“‘'([$€£+−-]?[A-Z0-9]/;

/**
 * Rejoin lines broken in the middle of a sentence, and keep the breaks that
 * mean something (list items, and a new sentence after a finished one).
 *
 *   "Inventories fell\nfor a fourth week\n; Chile cut guidance."
 *   → "Inventories fell for a fourth week; Chile cut guidance."
 */
export function joinBrokenLines(text: string): string {
  const out: string[] = [];
  for (const raw of (text ?? "").split(/\r?\n+/)) {
    const line = raw.replace(/[ \t]+/g, " ").trim();
    if (!line) continue;
    const prev = out[out.length - 1];
    const fresh = prev === undefined || LIST_MARK.test(line) || (ENDS_SENTENCE.test(prev) && STARTS_SENTENCE.test(line));
    if (fresh) out.push(line);
    // Punctuation that opens a line belongs to the line before it, unspaced.
    // …and nothing is spaced away from the bracket it opens in.
    else out[out.length - 1] = /^[,.;:!?%)\]]/.test(line) || /[([]$/.test(prev) ? prev + line : `${prev} ${line}`;
  }
  return out.join("\n");
}

/** One line of prose, whatever breaks it arrived with. */
export const oneLine = (text: string): string => joinBrokenLines(stripMarkers(text)).replace(/\s*\n\s*/g, " ").replace(/\s{2,}/g, " ").trim();

const ABBREV = /(?:\b(?:U\.S|U\.K|E\.U|Inc|Corp|Co|Ltd|vs|est|approx|Dr|Mr|Ms|St|No|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)|\b[A-Z]|e\.g|i\.e)\.$/;

/** Split prose into sentences without breaking on "U.S." or "9.65%". */
export function sentences(text: string): string[] {
  const parts = (text ?? "").split(/(?<=[.!?]["”’')]*)\s+(?=["“‘'($€£+−]?[A-Z0-9])/);
  const out: string[] = [];
  for (const p of parts) {
    const s = p.trim();
    if (!s) continue;
    if (out.length && ABBREV.test(out[out.length - 1])) out[out.length - 1] += ` ${s}`;
    else out.push(s);
  }
  return out;
}

export const words = (s: string): number => (s.trim() ? s.trim().split(/\s+/).length : 0);

const capital = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Cut to `max` characters at a word boundary, and say so. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.5 ? cut.slice(0, at) : cut).replace(/[\s,;:—–-]+$/, "")}…`;
}

// ---------------------------------------------------------------- narration

// The model describing its own work, as opposed to describing the market. Both
// halves are required: a desk may say "I'm leaning toward energy", and that is
// the product; "I'll search for energy headlines" is the machinery.
const SELF = /^(?:ok(?:ay)?|alright|great|good|perfect|sure|now|first|next|then|so)?[\s,.!—–-]*(?:i['’]?ll\b|i will\b|i['’]?m (?:going to|now)\b|i am (?:going to|now)\b|i['’]?ve (?:now )?(?:got|gathered|verified|confirmed|completed|done|found)\b|i (?:have|now have|need|want|should|can now)\b|let me\b|let['’]?s\b|time to\b)/i;
const WORK = /\b(?:search(?:es|ing)?|verif(?:y|ies|ied|ying|ication)|check(?:s|ing)?|look(?:ing)? (?:up|for|into)|pull(?:ing)?|gather(?:ing|ed)?|confirm(?:ing|ed)?|writ(?:e|ing)|draft(?:ing)?|compil(?:e|ing)|commit(?:ting)?|assembl(?:e|ing)|synthesi[sz](?:e|ing)|identif(?:y|ying)|picture|proceed|orient(?:ing)?|dig(?:ging)?|enough|sufficient|brief|format|output)\b/i;
const PLAIN_NARRATION = /^(?:searching (?:for|the)|running (?:a few|some|targeted)|based on (?:my|these|the) (?:search|research)|here(?:['’]s| is) (?:the|today['’]s|your|my) (?:brief|opportunity brief|output)|with (?:that|these) (?:searches|checks|results))/i;

// A report on the brief instead of the market: "Nothing new converged on
// construction", "Standing copper calls lack confirmation". The instructions
// forbid it; this is for the day they are ignored. Kept narrow, because "No new
// tariffs were announced" and "yields converged" are news.
const DESK_TALK = /^(?:(?:there (?:is|was|were) )?(?:nothing|none|no)\s+(?:[\w'’-]+\s+){0,4}converg|(?:(?:the|our|yesterday['’]s) )?standing\s+(?!at\b)(?:[\w'’/-]+,?\s+){0,6}(?:calls?|ideas?)\b)/i;

export const isNarration = (sentence: string): boolean =>
  PLAIN_NARRATION.test(sentence.trim()) || DESK_TALK.test(sentence.trim()) || (SELF.test(sentence.trim()) && WORK.test(sentence));

/** Drop sentences where the model narrates its own process, and exact repeats. */
export function stripNarration(text: string): string {
  const seen = new Set<string>();
  return (text ?? "").split(/\n+/).map((para) => sentences(para).filter((s) => {
    if (isNarration(s)) return false;
    const key = s.toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (key.length > 24 && seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(" ")).filter(Boolean).join("\n");
}

/**
 * The opening text of a brief, cleaned. A leaked draft leaves the marker in the
 * middle ("…movers.\n\nI'll run a few searches.\n===INTRO===\nToday's…"); what
 * follows the LAST one is the text the desk meant to publish.
 */
export function cleanIntro(text: string | null | undefined): string {
  const s = text ?? "";
  const marks = [...s.matchAll(/===\s*(?:INTRO|HEADLINE|READ)\s*===/gi)];
  const last = marks.filter((m) => /INTRO|HEADLINE/i.test(m[0])).pop();
  const tail = last ? s.slice(last.index! + last[0].length) : s;
  // A marker with nothing after it: the draft before it is all there is.
  const use = tail.trim() ? tail : s;
  return stripNarration(joinBrokenLines(stripMarkers(use)));
}

const asHeadline = (s: string) => capital(s.replace(/[\s.;:,—–-]+$/, "").trim());

/**
 * An opening paragraph as a headline and the lines under it.
 *
 * Briefs written to the current format store the headline on its own line. For
 * older ones the first sentence is the headline, cut at a clause boundary when
 * it runs long — and whatever was cut stays in the read, so nothing is lost.
 */
export function splitIntro(intro: string | null | undefined): { headline: string | null; read: string | null } {
  const text = cleanIntro(intro);
  if (!text) return { headline: null, read: null };
  const [first, ...rest] = text.split("\n");
  if (rest.length && words(first) <= 20 && sentences(first).length === 1) {
    return { headline: asHeadline(first), read: rest.join(" ").trim() || null };
  }
  const all = sentences(text.replace(/\n/g, " "));
  const lead = all[0], tail = all.slice(1).join(" ");
  if (words(lead) <= 18) return { headline: asHeadline(lead), read: tail || null };

  // Clauses that can stand alone after the cut. ", as" and ", with" cannot, so
  // they are not cut points, and ", and" is one only when it isn't closing a
  // list ("a commodity shock, a crowded AI complex, and insider buying").
  const cut = lead.match(/^(.{20,130}?)(?:;\s+|\s+[—–]\s+|,\s+(?:while|and|but)\s+)(.{12,})$/);
  const closesList = !!cut && cut[1].includes(",") && /^,\s+and\s/.test(lead.slice(cut[1].length));
  if (cut && !closesList && words(cut[1]) >= 5 && words(cut[1]) <= 20) {
    return { headline: asHeadline(cut[1]), read: `${capital(cut[2])}${tail ? ` ${tail}` : ""}` };
  }
  const colon = lead.match(/^(.{20,110}?):\s+(.{12,})$/);
  if (colon && words(colon[1]) >= 5) return { headline: asHeadline(colon[1]), read: `${capital(colon[2])}${tail ? ` ${tail}` : ""}` };
  return words(lead) <= 26
    ? { headline: asHeadline(lead), read: tail || null }
    : { headline: clip(asHeadline(lead), 110), read: text.replace(/\n/g, " ") };
}

/** Headline and read as one stored string; splitIntro is its inverse. */
export function joinIntro(headline: string | null, read: string | null): string | null {
  const h = headline?.trim();
  if (!h) return read?.trim() || null;
  return [/[.!?]$/.test(h) ? h : `${h}.`, read?.trim()].filter(Boolean).join("\n");
}

// ---------------------------------------------------------------- items

/**
 * "Accumulate — capacity sold out into 2027" → verb + hook.
 *
 * Splits on the first dash with space around it (or any em/en dash), so a
 * hyphen inside a word ("re-rate") stays in the hook. Advice mode writes the
 * verb in capitals; it reads in sentence case like everything else.
 */
export function splitAction(action: string | null | undefined): { verb: string; hook: string } {
  const a = oneLine(action ?? "");
  if (!a) return { verb: "", hook: "" };
  const m = a.match(/^(.*?)(?:\s+[-–—:]+\s+|\s*[—–]\s*|:\s+)(.*)$/);
  let head = (m ? m[1] : a).trim(), hook = (m ? m[2] : "").trim();
  // "Buy the dip on supply" with no dash: the verb is the first word.
  if (words(head) > 3) { const [v, ...rest] = head.split(/\s+/); hook = [rest.join(" "), hook].filter(Boolean).join(" — "); head = v; }
  return { verb: capital(head.toLowerCase()), hook: capital(hook.replace(/[\s.;]+$/, "")) };
}

/** Pull "Confirm: … · Kill: …" (how a brief is stored) back apart. */
export function splitChecks(checks: string | null | undefined): { confirm: string; kill: string } {
  const c = oneLine(checks ?? "");
  const k = c.search(/(?:^|[\s·|])kill\s*:/i), f = c.search(/(?:^|[\s·|])confirm\s*:/i);
  const strip = (s: string) => s.replace(/^[\s·|]*(?:confirm|kill)\s*:\s*/i, "").replace(/\s*[·•|]\s*$/, "").trim();
  return {
    confirm: f >= 0 ? strip(c.slice(f, k > f ? k : undefined)) : "",
    kill: k >= 0 ? strip(c.slice(k, f > k ? f : undefined)) : "",
  };
}

/** Split at a separator, ignoring any inside brackets. */
function splitOutside(s: string, sep: RegExp): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth = Math.max(0, depth - 1);
    else if (!depth) {
      const m = s.slice(i, i + 4).match(sep);
      if (m && m.index === 0) { out.push(s.slice(from, i)); i += m[0].length - 1; from = i + 1; }
    }
  }
  out.push(s.slice(from));
  return out.map((p) => p.trim()).filter(Boolean);
}

const MAX_SIGNALS = 4;
const MAX_SIGNAL_CHARS = 170;

/**
 * The evidence as short bullets. The current format separates them with " | ";
 * older briefs used numbered lists, "·", semicolons or plain sentences, tried
 * in that order so the strongest structure in the text wins.
 */
export function splitSignals(signals: string | null | undefined): string[] {
  // A line that ends in ";" is a semicolon list that wrapped, not a list of lines.
  const text = joinBrokenLines(stripMarkers(signals ?? "")).replace(/;\s*\n/g, "; ").trim();
  if (!text) return [];
  let parts = splitOutside(text.replace(/\n/g, " \n "), /^\s?\|\s?/);
  if (parts.length < 2) parts = text.split("\n");
  if (parts.length < 2) parts = text.split(/\s+(?=\(\d{1,2}\)\s)/);
  if (parts.length < 2) parts = splitOutside(text, /^\s[·•]\s/);
  if (parts.length < 2) parts = splitOutside(text, /^;\s/);
  if (parts.length < 2 && words(text) > 30) parts = sentences(text);
  const seen = new Set<string>();
  return parts
    .map((p) => capital(p.replace(/\s*\n\s*/g, " ").replace(LIST_MARK, "").replace(/^[\s;,·•|—–-]+|[\s;,|]+$/g, "").replace(/([^.])\.$/, "$1").trim()))
    .filter((p) => p.length > 2 && !isNarration(p) && !seen.has(p.toLowerCase()) && !!seen.add(p.toLowerCase()))
    .slice(0, MAX_SIGNALS)
    .map((p) => clip(p, MAX_SIGNAL_CHARS));
}

export const MAX_NAME = 28;
/** Legal tails that never help a reader. "Co", "Group" and "Holdings" are often part of the name, so they go only when it is too long. */
const LEGAL = /[,\s]+(?:inc|incorporated|corp|corporation|ltd|limited|plc|n\.?v|s\.?a|ag|llc|lp)\.?$/i;
const LOOSE_TAIL = /[,\s]+(?:co|company|holdings?|group)\.?$/i;
/** Companies, where the thing priced is the commodity: "Oil producers" on CL=F. */
const COMPANIES = /\b(?:producers?|miners?|drillers?|explorers?|refiners?|suppliers?|growers?|companies|firms|stocks|shares|equities)\b/i;
const DANGLING = /\s+(?:of|and|the|for|to|in|on|with|&|via|or|vs\.?|a|an)$/i;

/**
 * A company or asset, never a sentence.
 *
 * Commentary in brackets or after a dash goes; of "A / B" the first is kept,
 * except for a currency pair, which has a proper name. An asset we can identify
 * takes that name when what was written is still too long, or names the
 * companies that sell it: the call is priced on the oil, not on its producers.
 */
export function shortName(raw: string | null | undefined, ins?: ResolvedInstrument | null): string {
  const written = oneLine(raw ?? "").replace(/^["“]|["”]$/g, "");
  if (!written) return ins?.label ?? "";
  const asset = ins && ins.kind !== "equity" && ins.kind !== "etf" ? ins : null;
  // "USD/JPY" as a NAME reads better as "Dollar/yen"; the ticker keeps the code.
  if (asset && resolveInstrument(written)?.priced === asset.priced && /[/=^]|\d/.test(written)) return asset.label;
  let s = written.replace(/\s*\([^)]*\)?/g, " ").split(/\s+[—–-]+\s+|\s*[—–]\s*|:\s+/)[0];
  if (/\//.test(s) && asset?.kind !== "fx") s = s.split("/")[0];
  s = s.replace(/\s{2,}/g, " ").replace(/[\s,;:/&]+$/, "").trim();
  // "Crude oil long via tanker-risk premium" is a position; the thing is crude oil.
  s = s.replace(/^(.{3,}?)\s+(?:longs?|shorts?|underweight|overweight)(?:\s+(?:via|on|into|with|as)\b.*)?$/i, "$1").trim();
  if (!s) return asset?.label ?? clip(written, MAX_NAME);
  while (LEGAL.test(s) && words(s) > 1) s = s.replace(LEGAL, "").trim();
  if (asset && (s.length > MAX_NAME || COMPANIES.test(s))) return asset.label;
  while (s.length > MAX_NAME && LOOSE_TAIL.test(s)) s = s.replace(LOOSE_TAIL, "").trim();
  // "Community banks with insider clusters" is a name and then a description.
  if (s.length > MAX_NAME) s = s.match(/^(.{6,}?)\s+(?:with|exposed|via|amid|after|into|on|in|for|facing|benefiting)\s/i)?.[1] ?? s;
  if (s.length > MAX_NAME) {
    const cut = s.slice(0, MAX_NAME + 1);
    s = cut.slice(0, Math.max(cut.lastIndexOf(" "), 12)).trim();
    while (DANGLING.test(s)) s = s.replace(DANGLING, "");
  }
  return s;
}

/** The same idea under slightly different spellings: "Frontline plc", "Frontline (FRO)". */
export const nameKey = (raw: string | null | undefined): string =>
  shortName(raw).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** An item the desk filled a slot with. It says itself that there is nothing to act on. */
export function isFiller(o: { name?: string; thesis?: string; action?: string }): boolean {
  const all = `${o.name ?? ""} ${o.action ?? ""} ${(o.thesis ?? "").slice(0, 160)}`;
  return /\bnegative control\b|\bno (?:actionable |clear |real )?(?:signal|opportunity|idea|setup)s? (?:here|today|found)\b|\bnothing (?:here|to act on)\b|\bplaceholder\b/i.test(all);
}

/** Enough to act on: what it is, why, what to do, and how to know it's right or wrong. */
export function isWhole(o: { name?: string; thesis?: string; action?: string; confirm?: string; kill?: string }): boolean {
  return !!(o.name?.trim() && o.thesis?.trim() && o.action?.trim() && (o.confirm?.trim() || o.kill?.trim()));
}

/**
 * Did the output stop inside this item? Asked only of the last item of a brief
 * with no caveat after it. The kill line is the last field written, so an item
 * without one never finished, and one whose kill line stops mid-phrase did not
 * either: "Kill: the 10-year clo" is not a condition anyone can check.
 */
export function isCutOff(o: { name?: string; thesis?: string; action?: string; confirm?: string; kill?: string }): boolean {
  return !isWhole(o) || !o.kill?.trim() || !/[.!?)\]"”’'%]$/.test(o.kill.trim());
}
