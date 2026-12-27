import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser, isResponse, fail } from "@/lib/api";
import { gate, getPlanState } from "@/lib/entitlements";
import { PLANS, planHas } from "@/lib/plans";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordWriter } from "@/lib/supabase/records";
import { readMarketWide, fetchMarketWide } from "@/lib/snapshot";
import { BRIEF_MAX_TOKENS, buildSignalBundle, briefToRows, briefToDailyRow, readBriefOutput, splitVoices, type StoredBriefItem } from "@/lib/brief";
import { callsFromBrief, getCalibrationMemo, recordCalls } from "@/lib/calls";
import { getLevels, type Level } from "@/lib/levels";
import { getStanding } from "@/lib/standing";
import { emptyBrief, HISTORY_BRIEFS, toDailyBrief, type BriefRow } from "@/lib/briefView";
import type { DailyBrief, DailyBriefResponse } from "@/lib/marketTypes";
import { opportunityBriefPrompt } from "@/lib/prompts";
import { adviceFor, isHouseAccount } from "@/lib/advice";
import { getForecasts } from "@/lib/forecast";
import { getForecastMemo, recordForecasts } from "@/lib/forecastRecord";
import { getCachedSeries } from "@/lib/priceCache";
import { orEmpty, swallowed } from "@/lib/log";
import { askStream, BULK_MODEL } from "@/lib/anthropic";
import { textStreamResponse } from "@/lib/streamRoute";
import { SCOUT_PICK_COLUMNS, type ScoutPickRow } from "@/lib/types";
import { withinQuota, QUOTA_MESSAGE } from "@/lib/quota";

export const maxDuration = 300;

const KINDS = ["opportunity", "brief-intro"];

/**
 * scout_picks rows as one brief row, for accounts whose briefs predate the
 * daily_briefs history. No history there means nothing to compare with, so
 * every idea reads as new.
 */
function fromPicks(rows: ScoutPickRow[]): BriefRow | null {
  const intro = rows.find((r) => r.kind === "brief-intro");
  const picks = rows.filter((r) => r.kind === "opportunity");
  const at = picks[0]?.created_at ?? intro?.created_at ?? null;
  if (!picks.length && !intro) return null;
  return {
    id: null, brief_date: at ? at.slice(0, 10) : null, created_at: at,
    intro: intro?.why ?? null, caveat: intro?.check_text ?? null,
    items: picks.map((r): StoredBriefItem => ({
      name: r.name, ticker: r.symbol, cls: r.asset_class, horizon: r.data_source || "",
      thesis: r.why, signals: r.now_catalyst, checks: r.check_text, action: r.action || "", target: r.target || "",
    })),
  };
}

/**
 * The latest brief for one account, cleaned and compared with the ones before
 * it. A row whose every item turns out to be unusable is skipped for the one
 * before, so a run that was cut off early can't blank the page.
 */
async function readBrief(sb: SupabaseClient, userId: string, opts: { levels?: boolean } = {}): Promise<DailyBrief> {
  const { data, error } = await sb.from("daily_briefs")
    .select("id,brief_date,created_at,intro,caveat,items,kill_alert").eq("user_id", userId)
    .order("brief_date", { ascending: false }).limit(HISTORY_BRIEFS + 1);
  if (error) swallowed("brief: history", error);
  const rows = (Array.isArray(data) ? data : []) as BriefRow[];
  for (let i = 0; i < rows.length; i++) {
    const brief = toDailyBrief(rows[i], rows.slice(i + 1), opts);
    if (brief.items.length) return brief;
  }

  const picks = await sb.from("scout_picks").select(SCOUT_PICK_COLUMNS).eq("user_id", userId).in("kind", KINDS).order("created_at", { ascending: false });
  if (picks.error) throw new Error(picks.error.message);
  const row = fromPicks((picks.data ?? []) as ScoutPickRow[]);
  return row ? toDailyBrief(row, [], opts) : emptyBrief();
}

const respond = (brief: DailyBrief, house: boolean) =>
  NextResponse.json({ brief, house } satisfies DailyBriefResponse, { headers: { "Cache-Control": "private, no-store" } });

/**
 * The shared brief: the house account's latest (HOUSE_USER_ID, the same account
 * whose graded calls are published at /record), read through the service role
 * since RLS rightly hides another user's rows. Null when there isn't one to
 * show, so nobody is ever given someone else's brief by accident.
 */
async function sharedBrief(userId: string): Promise<DailyBrief | null> {
  const houseId = (process.env.HOUSE_USER_ID ?? "").trim().toLowerCase();
  if (!houseId || isHouseAccount(userId)) return null;
  try {
    // No advice-mode levels on the shared brief, even if an older house
    // brief carried some: entry / stop / size are never broadcast.
    const brief = await readBrief(createAdminClient(), houseId, { levels: false });
    return brief.items.length ? brief : null;
  } catch (err) { swallowed("brief: house read", err); return null; }
}

// GET: the latest opportunity brief for the signed-in user.
//
// A plan with `personal_brief` reads its own. Everyone else reads the shared one,
// and so does a member whose first brief hasn't been written yet: a real brief on
// day one beats an example, whatever the plan. What people pay for is one built
// around their own watchlist and themes.
export async function GET() {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;
  const { sb, user } = auth;

  const state = await getPlanState(sb, user);
  const personal = isHouseAccount(user.id) || state.source === "operator" || state.source === "fallback" || planHas(state.plan, "personal_brief");
  try {
    const own = personal ? await readBrief(sb, user.id) : null;
    if (own?.items.length) return respond(own, false);
    const shared = await sharedBrief(user.id);
    if (shared) return respond(shared, true);
    return respond(own ?? await readBrief(sb, user.id), false);
  } catch (err) {
    swallowed("brief: read", err);
    return fail(500, "Couldn't load your brief. Try again.", { code: "read_failed" });
  }
}

// POST: generate the brief on demand — same synthesis the nightly sweep runs,
// scoped to the current user's session (RLS enforces row ownership). STREAMS
// the raw synthesis text so opportunity cards appear as they're written; the
// parsed result is persisted after the last chunk.
export async function POST() {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;
  const { sb, user } = auth;

  // Daily anti-abuse cap first (cheap, plan-agnostic), then the plan: feature
  // check + one unit of the monthly "sweep" allowance, consumed before any paid
  // work and refunded below if the work doesn't produce a brief.
  if (!(await withinQuota(sb))) return fail(429, QUOTA_MESSAGE, { code: "daily_cap" });
  const g = await gate(sb, user, "brief");
  if (!g.ok) return g.response;
  const plan = PLANS[g.state.plan];

  let bundle: string;
  let crowding: Record<string, string> = {};
  try {
    // Market-wide signals: reuse today's cached snapshot (warmed by the nightly
    // cron) so a refresh doesn't refetch every external provider on a cold
    // instance. On a miss, fetch live with a short insider deadline so the
    // stream's first byte isn't held up. The user-specific parts stay live and cheap.
    const [marketWide, levels, standing, calibration, forecastRecord, themesRes, trackedRes, newsRes, settingsRes] = await Promise.all([
      readMarketWide(sb).then((cached) => cached ?? fetchMarketWide(2500)),
      // Normally one read of the price cache. Bounded for the morning it isn't:
      // the reader is waiting, and FRED's older levels stand in.
      Promise.race([getLevels(sb), new Promise<Level[]>((done) => setTimeout(() => done([]), 5000))]).catch(orEmpty("brief: price levels")),
      getStanding(sb, user.id),
      getCalibrationMemo(sb, user.id),
      getForecastMemo(sb),
      sb.from("themes").select("label").order("created_at", { ascending: true }).limit(plan.themesMax),
      sb.from("watchlist").select("symbol").order("created_at", { ascending: true }).limit(plan.watchlistMax),
      sb.from("news_items").select("headline,source,why,created_at").order("created_at", { ascending: false }).limit(10),
      sb.from("settings").select("*").eq("user_id", user.id).maybeSingle(),
    ]);

    // Bands for the tracked names. Depends on the watchlist above, so it costs
    // one extra hop before the stream opens — bounded, since it reads the shared
    // price cache. Filed to the ledger here too, not only in the nightly sweep:
    // a forecast the user was shown but that was never written down cannot be
    // graded, and an ungradeable forecast is the thing this layer exists to prevent.
    const forecasts = await getForecasts((trackedRes.data ?? []).map((t) => t.symbol), 21, (t) => getCachedSeries(sb, t))
      .catch(orEmpty("brief:forecasts"));
    await recordForecasts(forecasts);

    crowding = marketWide.pulse?.crowding ?? {};
    bundle = buildSignalBundle({
      levels,
      standing,
      movers: marketWide.movers,
      losers: marketWide.losers,
      mostActive: marketWide.mostActive,
      sectors: marketWide.sectors,
      headlines: (newsRes.data ?? []).map((n) => ({ head: n.headline, source: n.source, why: n.why, date: n.created_at })),
      macro: marketWide.macro,
      themes: (themesRes.data ?? []).map((t) => t.label),
      tracked: (trackedRes.data ?? []).map((t) => t.symbol),
      insiders: marketWide.insiders,
      odds: marketWide.odds,
      forecasts,
      forecastRecord,
      voices: splitVoices((settingsRes.data as { voices?: string } | null)?.voices),
      commodities: marketWide.commodities,
      fx: marketWide.fx,
      pulse: marketWide.pulse?.text,
      calibration,
    });
  } catch (err) {
    swallowed("brief: signals", err);
    await g.refund();
    return fail(502, "Couldn't gather today's signals. Try again.", { code: "signals_failed" });
  }

  return textStreamResponse(
    // BULK_MODEL, not the frontier model: the nightly brief already runs on it,
    // the output is a delimited format rather than prose, and the plan pricing
    // (UNIT_COST_USD.sweep ≈ $0.04) assumes the bulk-model cost for on-demand
    // briefs too. On the frontier model each refresh would cost several times
    // what the allowance was priced at.
    askStream(opportunityBriefPrompt(adviceFor(user.id, user.email)), [{ role: "user", content: bundle }], true, BRIEF_MAX_TOKENS, 6, { route: "brief", userId: user.id }, BULK_MODEL),
    async (full, ok) => {
      // Stream errored mid-flight — don't persist a truncated brief, and don't
      // charge for one.
      if (!ok) { await g.refund(); return; }
      const brief = readBriefOutput(full);
      if (!brief.items.length) { await g.refundUnusable(full); return; }
      const { error } = await recordWriter(sb).from("daily_briefs").upsert({ ...briefToDailyRow(user.id, brief), brief_date: new Date().toISOString().slice(0, 10) }, { onConflict: "user_id,brief_date" });
      if (error) swallowed("brief: save", error);
      const rows = briefToRows(user.id, brief);
      // Atomic replace so a failed insert can't leave the feed wiped.
      await recordWriter(sb).rpc("replace_scout_picks", { p_user: user.id, p_kinds: KINDS, p_rows: rows });
      // Calibration: file every actionable call, stamped with community
      // crowding at call time so the loop can grade hot vs quiet entries.
      await recordCalls(sb, user.id, callsFromBrief(brief.items, crowding));
    }
  );
}
