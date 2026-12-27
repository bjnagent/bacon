import { NextResponse } from "next/server";
import { requireUser, isResponse, readJson, fail, badRequest, str } from "@/lib/api";
import { recordWriter } from "@/lib/supabase/records";
import { expectedDirection } from "@/lib/callDirection";
import { isGradeable, resolveInstrument, type ResolvedInstrument } from "@/lib/instruments";
import { computeRoi, type RoiPoint } from "@/lib/market";
import { formatPrice } from "@/lib/marketTypes";
import { getCachedSeriesMany } from "@/lib/priceCache";
import type { StoredBriefItem } from "@/lib/brief";

export const maxDuration = 60;

// The hypothetical: $10,000 placed at each opportunity's flag-day level, valued
// at the latest close. Live (not stored) — "latest" moves — and grounded entirely
// in real closes, through the same resolver and price cache as grading, so an
// idea can't show one result here and another on the record. Items that name no
// single instrument are skipped, with the reason.
//
// Not metered: no model is involved, only price lookups.
const INVESTED = 10_000;
/** Reaches past a holiday week, so a brief dated on a closed day still finds the close before it. */
const LOOKBACK_DAYS = 10;

// Anything not priced in dollars carries preformatted levels ("155.20"), so the
// UI shows the entry → now basis in the instrument's own unit.
type Priced = { name: string; quoteKind?: "commodity" | "fx"; entryQuote?: string; asOfQuote?: string } & RoiPoint;
type RoiResult = Priced | { name: string; ticker: string; skipped: string };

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
  const items = (Array.isArray(row.items) ? row.items : []) as StoredBriefItem[];
  const since = String(row.brief_date).slice(0, 10);

  const plans = items.map((o): ResolvedInstrument | { skipped: string } => {
    const ins = resolveInstrument(o.ticker, o.name, o.cls);
    if (!ins) return { skipped: "Doesn't name one thing that can be priced" };
    if (!isGradeable(ins)) return { skipped: "A yield, not something you can buy" };
    // The stake buys the idea. Putting it into something the brief said to avoid would score the opposite of the call.
    if (expectedDirection(o.action ?? "") === -1) return { skipped: "The call was that it would fall, so nothing is bought" };
    return ins;
  });
  const symbols = plans.flatMap((p) => ("priced" in p ? [p.priced] : []));
  const from = new Date(Date.parse(since) - LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
  const series = await getCachedSeriesMany(sb, symbols.length ? [...symbols, "SPY"] : [], from);

  const results = items.map((o, i): RoiResult => {
    const plan = plans[i];
    if ("skipped" in plan) return { name: o.name, ticker: o.ticker || "—", skipped: plan.skipped };
    const s = series.get(plan.priced), roi = s && computeRoi(s, since, INVESTED);
    if (!roi) return { name: o.name, ticker: plan.label, skipped: "No price history for that day" };
    const own = plan.unit !== "$" || plan.kind === "commodity";
    return {
      name: o.name, ...roi, ticker: plan.label,
      ...(own ? { quoteKind: plan.kind === "fx" ? "fx" as const : "commodity" as const, entryQuote: formatPrice(roi.entryClose, plan.unit, plan.decimals), asOfQuote: formatPrice(roi.asOfClose, plan.unit, plan.decimals) } : {}),
    };
  });

  const priced = results.filter((r): r is Priced => "value" in r);
  const totals = priced.length ? {
    count: priced.length,
    invested: priced.reduce((s, r) => s + r.invested, 0),
    value: priced.reduce((s, r) => s + r.value, 0),
    asOf: priced.reduce((d, r) => (r.asOfDate > d ? r.asOfDate : d), ""),
    roiPct: 0,
    spyPct: null as number | null,
    alphaPct: null as number | null,
  } : null;
  if (totals) {
    totals.roiPct = (totals.value / totals.invested - 1) * 100;
    // Benchmark the same window against SPY — the honest question is alpha.
    const spySeries = series.get("SPY"), spy = spySeries && computeRoi(spySeries, since, INVESTED);
    if (spy) { totals.spyPct = spy.roiPct; totals.alphaPct = totals.roiPct - spy.roiPct; }
    // Snapshot the day's totals so the all-time scoreboard aggregates without
    // re-pricing. Best-effort.
    try { await recordWriter(sb).from("daily_briefs").update({ roi: { ...totals, since, at: new Date().toISOString() } }).eq("id", id).eq("user_id", user.id); } catch { /* additive */ }
  }

  return NextResponse.json({ since, invested: INVESTED, results, totals });
}
