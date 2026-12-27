import { NextResponse } from "next/server";
import { requireUser, isResponse, readJson, fail, badRequest, str } from "@/lib/api";
import { recordWriter } from "@/lib/supabase/records";
import { gate } from "@/lib/entitlements";
import { withinQuota, QUOTA_MESSAGE } from "@/lib/quota";
import { askCheap } from "@/lib/ai";
import { briefReviewPrompt } from "@/lib/prompts";
import { parseBriefReview } from "@/lib/parsers";
import { communityPulse } from "@/lib/grok";
import type { StoredBriefItem } from "@/lib/brief";
import { swallowed } from "@/lib/log";
import { raceAbort } from "@/lib/raceAbort";

export const maxDuration = 300;

/** Twice what a brief holds. */
const MAX_IDEAS = 10;

// "How did it age?" — web-search-grounded review of a past brief. Writes each
// item's outcome + verdict back onto the stored brief (the track record).
//
// A model call, so it is metered: it draws one unit of the monthly "update"
// allowance (route gate "track-update"), and runs on the cheap tier that
// allowance is priced for.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;
  const { sb, user } = auth;

  const body = await readJson<{ id?: unknown }>(req);
  if (!body) return badRequest();
  const id = str(body.id, 64);
  if (!id) return badRequest("Missing id");

  const { data: row, error } = await sb.from("daily_briefs").select("id,brief_date,items").eq("id", id).maybeSingle();
  if (error || !row) return fail(404, "Brief not found", { code: "not_found" });
  const items = (Array.isArray(row.items) ? row.items as (StoredBriefItem | null)[] : [])
    .filter((o): o is StoredBriefItem => !!(str(o?.name, 1) || str(o?.ticker, 1))).slice(0, MAX_IDEAS);
  if (!items.length) return badRequest("This brief has no ideas to review");
  // Old JSON goes into a paid prompt here, so each field is checked and cut to
  // the length of a real one before anything is spent.
  const ideas = items.map((o) => ({
    name: str(o.name, 80), ticker: str(o.ticker, 20), horizon: str(o.horizon, 40), thesis: str(o.thesis, 600),
    action: str(o.action, 200), target: str(o.target, 200), checks: str(o.checks, 600),
  }));

  // The daily abuse cap first, so a runaway loop is stopped before it costs a
  // unit of the monthly allowance.
  if (!(await withinQuota(sb))) return fail(429, QUOTA_MESSAGE, { code: "quota" });
  const g = await gate(sb, user, "track-update");
  if (!g.ok) return g.response;

  const listing = ideas.map((o, i) => `${i + 1}. ${o.name} (${o.ticker || "—"}) — horizon ${o.horizon || "?"} — thesis: ${o.thesis}${o.action ? ` — call: ${o.action}${o.target ? ` / ${o.target}` : ""}` : ""} — kill: ${o.checks}`).join("\n");
  // Community pulse joins the assessment: sentiment shift since the call is
  // part of "how did it age" (euphoria then vs silence now is itself a grade).
  const pulse = await raceAbort((signal) => communityPulse(ideas.map((o) => o.ticker || o.name), "grading past investment calls", signal, { route: "brief-review", userId: user.id }), 12_000, null);
  const pulseCtx = pulse ? `\n\nCURRENT COMMUNITY PULSE on these names (live X via Grok — weigh the sentiment SHIFT since the call in your outcomes):\n${pulse.text}` : "";
  const failed = () => fail(502, "The review didn't finish. Try again.", { code: "review_failed" });

  let text: string;
  try {
    text = await askCheap(briefReviewPrompt(String(row.brief_date)), [{ role: "user", content: `Opportunities flagged on ${row.brief_date}:\n${listing}${pulseCtx}\n\nReview what has happened to each since.` }], true, 1400, 4, { route: "brief-review", userId: user.id });
  } catch (err) {
    await g.refund();
    // The provider's message stays in the server log; the client gets a sentence.
    swallowed("brief-review", err);
    return failed();
  }
  const review = parseBriefReview(text);
  if (!review.items.length) { await g.refundUnusable(text); return failed(); }

  const reviewed = items.map((o, i) => {
    const key = (ideas[i].ticker || ideas[i].name).toUpperCase();
    const match = review.items.find((r) => r.ticker.toUpperCase().includes(key)) ?? review.items[i];
    return match ? { ...o, outcome: match.outcome, verdict: match.verdict } : o;
  });
  const reviewed_at = new Date().toISOString();
  const { error: saveErr } = await recordWriter(sb).from("daily_briefs").update({ items: reviewed, reviewed_at }).eq("id", id).eq("user_id", user.id);
  if (saveErr) swallowed("brief-review: save", saveErr);
  return NextResponse.json({ items: reviewed, reviewed_at, note: review.note });
}
