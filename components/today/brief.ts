// Pure helpers for Today: how an idea is described, how it has moved since it
// was flagged, and what changed since the last brief. No React and no I/O, so
// each is tested directly — these are the places a wrong label would mislead
// someone about a security.

import { closeAt, movePct, type BriefChanges, type DailyBrief, type Idea, type InstrumentKind, type PriceSeries, type TapeItem } from "@/lib/marketTypes";
import { sentences, words } from "@/lib/briefText";
import type { Trigger } from "@/lib/triggers";
import type { ChatContext } from "@/lib/chatContext";
import { resolveInstrument } from "@/lib/instruments";
import { mapClass } from "@/lib/lenses";
import { shortName } from "@/lib/displayName";

export type Tone = "pos" | "neg" | "warn" | "info" | "neutral";

/** Headlines and ideas name a tradable symbol unless the model wrote "—". */
export function hasTicker(o: { ticker?: string }): boolean {
  const t = (o.ticker ?? "").trim();
  return !!t && t !== "—" && t !== "-";
}

/** What Look up / Track / Ask act on. */
export function actOn(o: Pick<Idea, "symbol" | "ticker" | "name">): string {
  return (o.ticker || o.symbol || o.name).trim();
}

/** "est. $5.79" → "Est. $5.79", where it starts a line. */
export const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** The same, closed with a full stop when it has nothing to end on. */
export const fullStop = (t: string) => { const x = sentence(t.trim()); return !x || /[.!?…][”"’')\]]*$/.test(x) ? x : `${x}.`; };

/** What to call an idea in a sentence or on a button: "FRO", "Copper". */
export function callIt(o: Pick<Idea, "symbol" | "ticker" | "name" | "cls">): string {
  return shortName(o.ticker || o.symbol, o.cls) || o.name;
}

/** "New", "Day 4", "Was Watch": the idea against the briefs before it. */
export function standing(o: Pick<Idea, "status" | "run" | "prevVerb">): string {
  if (o.status === "new") return "New";
  if (o.status === "changed" && o.prevVerb) return `Was ${o.prevVerb}`;
  return `Day ${Math.max(o.run, 2)}`;
}

export interface SinceFlag { pct: number; from: number; date: string }

/**
 * The move since the idea was first flagged, from the close on that day.
 *
 * Null for an idea flagged after the last close we hold: there is no move yet,
 * and "0.0%" would read as "it went nowhere".
 */
export function sinceFlag(o: Pick<Idea, "firstFlagged" | "status">, series: PriceSeries | null): SinceFlag | null {
  if (!series || !o.firstFlagged) return null;
  const at = closeAt(series.points, o.firstFlagged);
  const last = series.points[series.points.length - 1];
  if (!at || !last || (at.d === last.d && !series.live)) return null;
  const pct = movePct(at.c, series.last);
  return pct == null ? null : { pct, from: at.c, date: at.d };
}

/** "Friday's brief", "yesterday's brief", "the Dec 11 brief". */
export function sinceLabel(since: string, now: number): string {
  const d = new Date(`${since}T12:00:00`);
  if (Number.isNaN(d.getTime()) || !now) return "the last brief";
  const days = Math.round((new Date(new Date(now).toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (days <= 0) return "this morning’s brief";
  if (days === 1) return "yesterday’s brief";
  if (days < 7) return `${d.toLocaleDateString("en-US", { weekday: "long" })}’s brief`;
  return `the ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })} brief`;
}

/** "2 new ideas, 1 changed, 3 still standing": says nothing about a count that is zero. */
export function countsLine(c: Pick<BriefChanges, "newCount" | "standingCount">, changed = 0): string {
  const parts: string[] = [];
  if (c.newCount) parts.push(`${c.newCount} new idea${c.newCount === 1 ? "" : "s"}`);
  if (changed) parts.push(`${changed} changed`);
  if (c.standingCount) parts.push(`${c.standingCount} still standing`);
  return parts.join(", ");
}

export type Stance = "up" | "down" | "wait";

/** Which way a call points, from its verb: for the arrow on its pill, never its colour. */
export function stance(verb: string): Stance {
  if (/^(?:buy|add|accumulate|long|own|start|build|overweight)/i.test(verb)) return "up";
  return /^(?:sell|trim|short|avoid|reduce|exit|cut|underweight|fade)/i.test(verb) ? "down" : "wait";
}

const KIND: Record<InstrumentKind, string> = { equity: "Stock", etf: "Fund", index: "Index", fx: "Currency", commodity: "Commodity", crypto: "Crypto", rate: "Interest rate" };

/** "Stock", "Commodity": what sort of thing it is, in a word. A theme has no price of its own. */
export function kindOf(o: Pick<Idea, "symbol" | "ticker" | "name" | "cls">, series: PriceSeries | null): string {
  const kind = series?.kind ?? resolveInstrument(o.symbol ?? o.ticker, o.name, o.cls)?.kind;
  return kind ? KIND[kind] : "Theme";
}

/** One sentence for the face of a card: the hook when it says something, else the case's first sentence. */
export function gist(o: Pick<Idea, "hook" | "thesis">): string {
  const hook = o.hook.trim();
  return fullStop(words(hook) >= 5 ? hook : sentences(o.thesis)[0] ?? hook);
}

/**
 * "est. +20% over 12 months, anchored to the enforcement ramp" → the figure,
 * and the reasoning behind it. The desk writes both in one breath; a reader
 * looking for the number should not have to read the sentence.
 */
export function figureFirst(text: string): { main: string; note: string } {
  const t = text.trim().replace(/[.;]+$/, "");
  const m = t.match(/^(.{2,44}?)(?:\s*[;—–]\s*|,\s+|\s+(?:because|based on|anchored|assuming|if|while|where)\s+)(.+)$/);
  if (m) return { main: sentence(m[1]), note: sentence(t.slice(m[1].length).replace(/^[\s;,—–]+/, "")) };
  return t.length <= 44 ? { main: sentence(t), note: "" } : { main: "", note: sentence(t) };
}

/** "Good morning", by the reader's own clock. */
export function greeting(now: number): string {
  const h = new Date(now).getHours();
  return h < 4 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** Longer than this and a headline is a paragraph wearing a headline's size. */
export const LONG_HEADLINE = 72;

/** The market item that moved most for what is normal for it, from its own recent days. */
export function standout(tape: TapeItem[]): TapeItem | null {
  let best: { t: TapeItem; z: number } | null = null;
  for (const t of tape) {
    if (t.change == null || t.changeUnit !== "%" || t.key === "vix" || /vix/i.test(t.label) || t.spark.length < 10) continue;
    const moves = t.spark.slice(1).map((v, i) => Math.abs((v / t.spark[i] - 1) * 100)).sort((a, b) => a - b);
    const usual = moves[Math.floor(moves.length / 2)] || 0.1;
    const z = Math.abs(t.change) / usual;
    if (!best || z > best.z) best = { t, z };
  }
  return best?.t ?? null;
}

const moved = (pct: number): string => {
  const a = Math.abs(pct), by = `${a.toFixed(1)}%`;
  return pct > 0 ? (a >= 2.5 ? `jumped ${by}` : `rose ${by}`) : a >= 2.5 ? `dropped ${by}` : `fell ${by}`;
};

/**
 * The last session in one plain line, from the figures alone: "Brent jumped
 * 3.7%. Stocks barely moved." Stands in for a headline that is missing or runs
 * to a paragraph. Null when there is nothing solid to say.
 */
export function marketLine(tape: TapeItem[]): string | null {
  const stocks = tape.find((t) => t.symbol === "^GSPC" || /s&p/i.test(t.label));
  if (!stocks || stocks.change == null) return null;
  const s = Math.abs(stocks.change) < 0.35 ? "barely moved" : moved(stocks.change);
  const top = standout(tape);
  if (!top || top === stocks || Math.abs(top.change!) < 1) return `Stocks ${s}.`;
  return `${top.label} ${moved(top.change!)}. Stocks ${s}.`;
}

/** Sentence-cased trigger copy and its tone. A breached stop is the loudest thing on an idea. */
export function triggerView(t: Trigger): { tone: Tone; title: string; body: string } {
  if (t.kind === "stop") {
    return {
      tone: "neg", title: "Stop breached",
      body: /above/.test(t.label) ? "Price has run above this call’s stop level." : "Price is through this call’s stop level.",
    };
  }
  if (t.kind === "target") return { tone: "pos", title: "Target reached", body: "Price has reached the stated target." };
  return { tone: "info", title: "In entry range", body: "Price is inside the stated entry range." };
}

/** Compact relative time against an explicit clock (render stays pure). */
export function ago(iso: string | null | undefined, now: number): string | null {
  if (!iso || !now) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24); return `${d}d ago`;
}

/** "Sunday, October 11" in the reader's own locale and time zone. */
export function localDateLabel(now: number): string {
  return new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}

/**
 * When the brief on screen was written, for a reader whose day has moved on:
 * "Written yesterday at 9:02 PM", "Written Friday, December 18". Null when it was
 * written today, by the reader's own clock.
 *
 * The nightly brief lands in the evening in Asia, and a failed night leaves the
 * last one up, so today's date alone would pass old calls off as this morning's.
 */
export function writtenLabel(brief: Pick<DailyBrief, "generatedAt" | "briefDate"> | null, now: number): string | null {
  const at = brief?.generatedAt ?? (brief?.briefDate ? `${brief.briefDate}T12:00:00` : null);
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime()) || !now) return null;
  const days = Math.round((new Date(new Date(now).toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (days <= 0) return null;
  if (days > 1) return `Written ${localDateLabel(d.getTime())}`;
  return brief!.generatedAt ? `Written yesterday at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : "Written yesterday";
}

/** What writing a brief now costs, for beside the button. Empty when it isn't counted, or there are none to spend. */
export function briefCost(left: number | null): string {
  if (!left) return "";
  return left === 1 ? "Uses the last new brief you have this month." : `Uses 1 of the ${left} new briefs you have left this month.`;
}

/** The chat context an idea opens with — grounded in exactly what the page says. */
export function ideaChatContext(o: Idea): ChatContext {
  const sym = actOn(o);
  return {
    kind: "asset", asset: sym, cls: mapClass(o.cls), title: callIt(o), sub: "today's brief",
    notes: `From today's brief — ${o.verb}: ${o.hook}. Thesis: ${o.thesis} Signals: ${o.signals.join("; ")}. Confirm: ${o.confirm} Kill: ${o.kill}`,
  };
}

/** Symbols a brief needs prices for (deduped, stable order). */
export function briefSymbols(b: DailyBrief | null | undefined): string[] {
  return [...new Set((b?.items ?? []).map((o) => o.symbol).filter((x): x is string => !!x))];
}
