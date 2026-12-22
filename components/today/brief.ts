// Pure helpers for Today: how an idea is described, how it has moved since it
// was flagged, and what changed since the last brief. No React and no I/O, so
// each is tested directly — these are the places a wrong label would mislead
// someone about a security.

import { closeAt, movePct, type BriefChanges, type DailyBrief, type Idea, type PriceSeries } from "@/lib/marketTypes";
import type { Trigger } from "@/lib/triggers";
import type { ChatContext } from "@/lib/chatContext";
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

/** The standing idea that has moved furthest since it was flagged. */
export function biggestSinceFlag(items: Idea[], get: (s: string | null) => PriceSeries | null): { idea: Idea; move: SinceFlag } | null {
  let best: { idea: Idea; move: SinceFlag } | null = null;
  for (const idea of items) {
    if (idea.status === "new") continue;
    const move = sinceFlag(idea, get(idea.symbol));
    if (move && (!best || Math.abs(move.pct) > Math.abs(best.move.pct))) best = { idea, move };
  }
  return best;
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
