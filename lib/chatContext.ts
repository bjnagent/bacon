// Chat context: what the user is looking at when they open the chat, and the
// starter questions for it. Kept apart from lib/prompts on purpose — the chat
// sheet and the app shell need these in the BROWSER, and importing them from
// lib/prompts shipped every system prompt (~35 KB of the product's prompt
// engineering) to every client.

import type { DailyBrief } from "./marketTypes";

export type ChatKind = "asset" | "tracked" | "radar" | "news" | "news-feed" | "frameworks" | "sizing" | "general";

export interface ChatContext {
  kind: ChatKind;
  asset?: string;
  cls?: string;
  thesis?: string;
  update?: string;
  assets?: string[];
  headline?: string;
  ticker?: string;
  title?: string;
  sub?: string;
  notes?: string; // grounding from what the user is viewing (e.g. the lens read)
}

/** Asking from Today: Bacon has read the same brief, so "which idea is strongest?" can be answered. */
export function briefContext(b: Pick<DailyBrief, "headline" | "read" | "items"> | null | undefined): ChatContext {
  if (!b?.items?.length) return { kind: "general", title: "Ask Bacon" };
  const ideas = b.items.map((o) => `- ${o.name}${o.ticker && o.ticker !== o.name ? ` (${o.ticker})` : ""}: ${o.verb}. ${o.thesis} Wrong if: ${o.kill}`);
  return {
    kind: "general", title: "Ask Bacon", // Something with a price first: it makes a better question than a theme does.
    assets: [...b.items].sort((x, y) => Number(!x.symbol) - Number(!y.symbol)).slice(0, 3).map((o) => o.name).filter(Boolean),
    notes: ["Today's brief.", b.headline, b.read, "Its ideas:", ...ideas].filter(Boolean).join("\n").slice(0, 5800),
  };
}

interface DeriveTarget { asset?: string; cls?: string }
interface DeriveItem { asset: string }

export function deriveContext(view: string, target: DeriveTarget | null, items: DeriveItem[] | null): ChatContext {
  if (view === "analyze" && target && target.asset) return { kind: "asset", asset: target.asset, cls: target.cls, title: String(target.asset).toUpperCase(), sub: target.cls };
  if (view === "news") return { kind: "news-feed", title: "Today's headlines" };
  if (view === "radar" && items && items.length) return { kind: "radar", title: "Your watchlist", sub: `${items.length} name${items.length === 1 ? "" : "s"}`, assets: items.map((i) => i.asset) };
  return briefContext(null);
}

export function chatStarters(ctx: ChatContext | null): string[] {
  switch (ctx && ctx.kind) {
    case "asset": return ["What's the best case for it, and against it?", "What would prove this wrong?", "What should I check first?", "Is most of this already in the price?"];
    case "tracked": return ["What's changed recently that matters?", "What's the next event to watch?", "What would prove me wrong?", "Give me both sides in brief."];
    case "radar": return ["Which of these looks riskiest right now?", "Am I betting on one thing too many times?", "Which has big news coming up?", "Which deserves a closer look first?"];
    case "news": return ["What does this actually mean for the stock?", "Is it already in the price?", "What should I check before acting?", "Who else does this affect?"];
    case "news-feed": return ["What's the most important headline right now?", "Anything here worth a closer look?", "How has the market reacted?"];
    case "frameworks": return ["How do I use these reads together?", "What matters most for a currency?", "When the reads disagree, what then?"];
    case "sizing": return ["How much should I put into an idea I half believe?", "What is fractional Kelly?", "What if my ideas all move together?"];
    default: {
      const first = ctx?.assets?.[0];
      return first
        ? ["What moved markets today, and why?", `${first}: what could go wrong?`, "Which of today's ideas is the strongest?"]
        : ["What moved markets today, and why?", "What should I watch this week?", "Explain interest rates like I'm new to this."];
    }
  }
}
