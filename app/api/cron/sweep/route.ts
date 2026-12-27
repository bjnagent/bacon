import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCronRequest } from "@/lib/cronAuth";
import { askCheap } from "@/lib/ai";
import { scoutPrompt, moversScoutPrompt, trackingUpdatePrompt, newsPrompt } from "@/lib/prompts";
import { parseScout, parseTrackingUpdate, parseNews, type NewsResult, type ScoutResult } from "@/lib/parsers";
import { MARKET_SOURCE } from "@/lib/market";
import { callsFromBrief, getCalibrationMemo, recordCalls } from "@/lib/calls";
import { getLevels, type Level } from "@/lib/levels";
import { readMarketWide, fetchMarketWide, cacheMarketWide, type MarketWide } from "@/lib/snapshot";
import { generateBrief, briefToRows, briefToDailyRow, splitVoices } from "@/lib/brief";
import { sendBriefEmail, emailEnabled } from "@/lib/email";
import { mapClass } from "@/lib/lenses";
import { orEmpty, orNull, swallowed } from "@/lib/log";
import { adviceEmails, adviceEnabled, isHouseAccount } from "@/lib/advice";
import { getForecasts } from "@/lib/forecast";
import { getForecastMemo, recordForecasts } from "@/lib/forecastRecord";
import { getCachedSeries } from "@/lib/priceCache";
import { notifyUser } from "@/lib/push";
import { dayLabel } from "@/lib/marketClock";
import { getStanding } from "@/lib/standing";
import { PLANS, THEME_LABEL_MAX } from "@/lib/plans";
import { NEWS_FOCUS_MAX, NEWS_SOURCE_MAX } from "@/components/account/settings";
import { briefForEmail, pricesForEmail } from "../_lib/briefEmail";
import {
  allSettings, briefPushBody, emailFor, entitled, hasFeature, houseUserId, isDue, loadCronAccounts, mapPool, within, type CronAccount,
} from "../_lib/accounts";

// Background sweep: surface fresh opportunities (today's real movers + theme
// scout) into each user's "fresh finds" feed, build their brief, and refresh
// their tracked names — even with the tab closed. Daily on Vercel Cron, in three
// entries twenty minutes apart: one run can only serve so many members, and each
// later one picks up whoever is still due. Protected by CRON_SECRET.
//
// Who it runs for — every condition must hold:
//   1. Due: auto-sweep on (scout_interval_minutes > 0) and their cadence lapsed.
//   2. Entitled: their plan includes `personal_brief` (Pro, Desk, the reverse
//      trial, the operator). Free accounts read the shared house brief instead.
//   3. A bacon footprint (see `hasFootprint`).
// The house account (HOUSE_USER_ID) skips 2 and 3 and runs daily even with its
// toggle off: it IS the free tier's house brief and the public /record.
//
// Grading of calls is NOT here — it runs for every account in /api/cron/watch.
export const maxDuration = 300;

/** Users swept at once. Each fires ~10 AI calls concurrently. */
const POOL = 3;
/** Stop STARTING new users past this point so the run returns its counts instead of being killed. */
const START_BUDGET_MS = 230_000;
/** Stop WAITING for any AI reply past this point: what is left is for saving, delivering and putting the rest back in line. */
const REPLY_BUDGET_MS = 270_000;
/** How long the headlines, theme picks and followed names may take. The brief has the whole run; these are extras. */
const SIDE_JOB_MS = 60_000;
/** A brief the member asked for this recently is the one they are reading, so it stays. */
const KEEP_MS = 12 * 60 * 60_000;
/** Followed names checked per member per night. */
const NAMES = 6;

interface MoverPick { name: string; ticker: string; cls: string; why: string; now: string; check: string; change_pct: string | null }
interface ScoutInsert { user_id: string; name: string; symbol: string; asset_class: string; why: string; now_catalyst: string; check_text: string; change_pct: string | null; data_source: string | null; kind: string }
interface SettingsRow {
  user_id: string;
  scout_interval_minutes: number | null;
  last_sweep_at: string | null;
  news_source: string | null;
  news_focus: string | null;
  brief_email_enabled: boolean | null;
  push_enabled?: boolean | null;
  voices: unknown;
}
interface Shared { moverPicks: MoverPick[]; mw: MarketWide; levels: Level[]; forecastRecord: string; deadline: number }
/**
 * One run's hold on an account, let go at the end unless a brief stands. Once
 * one is saved the hold is kept whatever fails afterwards: that is what stops a
 * later run from writing, or delivering, a second one.
 */
interface Claim { at: string; hasBrief: boolean }
interface TrackedName { id: string; symbol: string; asset_class: string; status: string | null }
type DailyRow = ReturnType<typeof briefToDailyRow> & { brief_date: string };
interface Delivered { emailed: boolean; pushed: boolean }
interface SweepResult extends Delivered { brief: "saved" | "kept" | "none" }

// Never under a day: with three entries a day, a shorter cadence would be swept three times.
const cadenceMs = (s: SettingsRow) => Math.max(s.scout_interval_minutes ?? 0, 1440) * 60_000;

export async function GET(req: Request) {
  if (!isCronRequest(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const started = Date.now();
  const admin = createAdminClient();
  const house = houseUserId();

  const { rows: settings, error: settingsErr } = await allSettings<SettingsRow>(admin, "sweep");
  if (settingsErr) {
    console.error(`[sweep] couldn't read settings: ${settingsErr.message}`);
    return NextResponse.json({ ok: false, error: "settings unavailable" }, { status: 500 });
  }
  if (house && !settings.some((s) => s.user_id === house)) {
    const { data: h } = await admin.from("settings").select("*").eq("user_id", house).maybeSingle();
    if (h) settings.push(h as SettingsRow);
    else console.warn("[sweep] HOUSE_USER_ID has no settings row — the house brief can't run");
  }

  const now = Date.now();
  const due = settings
    .filter((u) => isDue(u.last_sweep_at, cadenceMs(u), now))
    // The house first: its brief is the one every free member reads. Then
    // oldest-served first, so a mid-run timeout doesn't drop the SAME tail every
    // night — the users waiting longest get processed first each run.
    .sort((a, b) => Number(b.user_id === house) - Number(a.user_id === house) || (String(a.last_sweep_at ?? "") < String(b.last_sweep_at ?? "") ? -1 : 1));
  if (!due.length) return NextResponse.json({ ok: true, swept: 0 });

  // Entitlement first: one round trip for every due account, and it removes
  // the free accounts before the per-account footprint queries below.
  const { accounts, via } = await loadCronAccounts(admin, due.map((u) => u.user_id));
  const paid = due.filter((u) => entitled(accounts.get(u.user_id), "personal_brief", house));
  const unentitled = due.length - paid.length;

  // Sweeping is gated on the account having actually USED bacon, not merely
  // existing.
  //
  // This Postgres project is shared with another app, so every signup THERE
  // lands in the same auth.users, and handle_new_user() provisions bacon
  // profiles/settings rows for it. Those accounts are indistinguishable from
  // real ones in the settings table — which is exactly how six of them ended up
  // swept nightly, generating research briefs nobody had asked for and billing
  // real money for it. A settings row means someone signed up to *an* app; only
  // a footprint means they use this one. (The entitlement check above doesn't
  // replace this: every new account starts on the Pro reverse trial.)
  //
  // Footprint counts only what a PERSON creates: any UI interaction, a tracked
  // name, or a chat message. Briefs and filed calls are deliberately excluded —
  // the sweep writes those itself, so counting them would make the first sweep
  // self-justifying and the gate could never close again.
  const hasFootprint = async (userId: string): Promise<boolean> => {
    for (const table of ["user_events", "watchlist", "chat_messages"] as const) {
      const { data, error } = await admin.from(table).select("user_id").eq("user_id", userId).limit(1);
      if (error) swallowed(`sweep: footprint ${table} ${userId}`, error);
      if (data?.length) return true;
    }
    return false;
  };
  const footprints = await mapPool(paid, 10, (u) => (u.user_id === house ? Promise.resolve(true) : hasFootprint(u.user_id)));
  const active = paid.filter((_, i) => footprints[i]);
  const skipped = paid.length - active.length;
  // Reported rather than silent: "swept 2, skipped 6" is the line that would
  // have made the contamination obvious weeks earlier.
  if (skipped) console.warn(`[sweep] skipped ${skipped} account(s) with no bacon footprint`);
  if (!active.length) return NextResponse.json({ ok: true, swept: 0, skipped, unentitled, via });

  // Market-wide signals → build the day's snapshot ONCE (and cache it so
  // Sweep-now reuses it), then reuse across every user in this sweep.
  const empty: MarketWide = { movers: [], losers: [], mostActive: [], sectors: [], macro: [], commodities: [], fx: [], insiders: [] };
  let mw: MarketWide = empty;
  let moverPicks: MoverPick[] = [];
  try {
    mw = (await readMarketWide(admin)) ?? await (async () => { const b = await fetchMarketWide(); await cacheMarketWide(admin, b); return b; })();
    if (mw.movers.length) {
      // Shared across every swept user → metered as a system cost (no userId).
      const text = await within(SIDE_JOB_MS, askCheap(moversScoutPrompt(mw.movers), [{ role: "user", content: "Explain these movers and what to verify." }], true, 1400, 6, { route: "sweep:movers" }));
      moverPicks = parseScout(text).picks.map((p) => {
        const m = mw.movers.find((mv) => (mv.ticker || "").toUpperCase() === (p.ticker || "").toUpperCase());
        return { name: p.name, ticker: p.ticker, cls: p.cls, why: p.why, now: p.now, check: p.check, change_pct: m?.changePct ?? null };
      });
    }
  } catch (e) { swallowed("sweep: market-wide snapshot", e); /* degrade to theme scout only */ }

  // How the mechanical price bands have actually scored against realised closes.
  // Global, not per-user — a forecast is a statement about a symbol — so it is
  // resolved once per sweep rather than once per swept account.
  const [forecastRecord, levels] = await Promise.all([
    getForecastMemo(admin).catch(() => ""),
    getLevels(admin).catch(orEmpty("sweep: price levels")),
  ]);
  const shared: Shared = { moverPicks, mw, levels, forecastRecord, deadline: started + REPLY_BUDGET_MS };

  // Bounded concurrency + per-user isolation: one user's throw (or slow run)
  // never aborts the sweep or serializes the rest to the 300s ceiling. Users not
  // started before the budget runs out stay unclaimed — still due, and first in
  // line next run.
  let swept = 0, failed = 0, raced = 0, deferred = 0, unwritten = 0, briefs = 0, kept = 0, emailed = 0, pushed = 0;
  await mapPool(active, POOL, async (u) => {
    if (Date.now() - started > START_BUDGET_MS) { deferred++; return; }
    let held: Claim | null = null;
    try {
      held = await claim(admin, u);
      if (!held) { raced++; return; }
      const r = await sweepUser(admin, u, accounts.get(u.user_id)!, shared, held);
      swept++;
      if (r.brief === "saved") briefs++;
      if (r.brief === "kept") kept++;
      if (r.emailed) emailed++;
      if (r.pushed) pushed++;
    } catch (e) {
      failed++;
      console.error("sweepUser failed", u.user_id, e);
    } finally {
      if (held && !held.hasBrief) { unwritten++; await release(admin, u, held); }
    }
  });
  // Errors, not warnings: each of these is a member still without a brief.
  if (deferred) console.error(`[sweep] time budget reached — ${deferred} account(s) left for the next run`);
  if (unwritten) console.error(`[sweep] no brief written for ${unwritten} account(s)`);
  return NextResponse.json({ ok: true, swept, failed, skipped, unentitled, raced, deferred, briefs, kept, emailed, pushed, via });
}

/**
 * Claim the user before any slow work: advance last_sweep_at only if it still
 * holds the value this run read (compare-and-set). A timed-out run then leaves
 * the user swept-for-today rather than perpetually due, and two overlapping
 * runs can't both spend a night's AI budget on the same account. Null when
 * another run got there first.
 */
async function claim(admin: SupabaseClient, s: SettingsRow): Promise<Claim | null> {
  const at = new Date().toISOString();
  let q = admin.from("settings").update({ last_sweep_at: at }).eq("user_id", s.user_id);
  q = s.last_sweep_at ? q.eq("last_sweep_at", s.last_sweep_at) : q.is("last_sweep_at", null);
  const { data, error } = await q.select("user_id");
  if (error) throw new Error(`claim failed: ${error.message}`);
  return data?.length ? { at, hasBrief: false } : null;
}

/**
 * Tonight's names: the ones checked longest ago. One whose last check failed
 * keeps its old date, because the app shows it. Those get half the places at
 * most, in turn, or a few that always fail would hold every place for good.
 */
function namesToCheck(names: TrackedName[]): TrackedName[] {
  const failed = names.filter((n) => n.status === "error"), rest = names.filter((n) => n.status !== "error");
  const from = Math.floor(Date.now() / 86_400_000) % (failed.length || 1);
  const retries = [...failed.slice(from), ...failed.slice(0, from)].slice(0, Math.max(NAMES / 2, NAMES - rest.length));
  return [...rest.slice(0, NAMES - retries.length), ...retries];
}

/** Undo our own claim, and only ours, so the next run tries this member again. */
async function release(admin: SupabaseClient, s: SettingsRow, held: Claim): Promise<void> {
  const { error } = await admin.from("settings").update({ last_sweep_at: s.last_sweep_at }).eq("user_id", s.user_id).eq("last_sweep_at", held.at);
  if (error) swallowed(`sweep: release ${s.user_id}`, error);
}

async function sweepUser(admin: SupabaseClient, s: SettingsRow, acct: CronAccount, shared: Shared, held: Claim): Promise<SweepResult> {
  const userId = s.user_id;
  const { moverPicks, mw, levels, forecastRecord } = shared;

  // Advice mode is an account entitlement keyed by email. The plan lookup
  // already returned it; the per-account fallback only fetches one when an
  // allowlist exists to match it against.
  // Never for the house account: its brief is broadcast to every free member.
  const advice = !isHouseAccount(userId) && (adviceEmails().length ? adviceEnabled(await emailFor(admin, acct)) : false);
  const voices = splitVoices(s.voices);
  // Members write their own themes and settings, so what a night costs is bounded
  // here and not only where the app saves them.
  const plan = PLANS[userId === houseUserId() ? "desk" : acct.plan.plan];
  const newsSource = (s.news_source || "All").slice(0, NEWS_SOURCE_MAX);
  const newsFocus = (s.news_focus || "").slice(0, NEWS_FOCUS_MAX);

  const [{ data: themes }, { data: items }, { data: cachedNews }, standing, calibration] = await Promise.all([
    admin.from("themes").select("label").eq("user_id", userId).order("created_at", { ascending: true }).limit(plan.themesMax),
    admin.from("watchlist").select("id,symbol,asset_class,status").eq("user_id", userId).order("last_scan_at", { ascending: true, nullsFirst: true }).limit(200),
    admin.from("news_items").select("headline,source,why,created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(10),
    getStanding(admin, userId),
    getCalibrationMemo(admin, userId),
  ]);
  const themeLabels = (themes ?? []).map((t) => String(t.label).slice(0, THEME_LABEL_MAX));
  const tracked = namesToCheck((items ?? []) as TrackedName[]);

  // The account was due, so a brief this recent is one the member asked for: it
  // is what tonight delivers. Never the house's: every free member is waiting for
  // a new one.
  const { data: asked } = await admin.from("daily_briefs").select("brief_date,created_at,intro,caveat,items").eq("user_id", userId)
    .gte("created_at", new Date(Date.now() - KEEP_MS).toISOString()).order("created_at", { ascending: false }).limit(1);
  const kept = userId === houseUserId() ? undefined : (asked as DailyRow[] | null)?.[0];
  held.hasBrief = !!kept;

  // Fire the user's AI calls concurrently.
  const sideJobsEnd = Math.min(Date.now() + SIDE_JOB_MS, shared.deadline);
  const themeScoutP: Promise<ScoutResult | null> = themeLabels.length
    ? askCheap(scoutPrompt(themeLabels), [{ role: "user", content: `Themes: ${themeLabels.join("; ")}` }], true, 1100, 6, { route: "sweep:scout", userId }).then(parseScout).catch(orNull("sweep:scout"))
    : Promise.resolve(null);
  const newsP: Promise<NewsResult | null> = askCheap(
    newsPrompt(newsSource, newsFocus),
    [{ role: "user", content: `Source focus: ${newsSource}\nTopic focus: ${newsFocus || "(general markets)"}\n\nSurface the latest market-moving business headlines now.` }],
    true,
    1500,
    4,
    { route: "sweep:news", userId },
  ).then(parseNews).catch(orNull("sweep:news"));
  const trackP = tracked.map((it) =>
    askCheap(trackingUpdatePrompt(), [{ role: "user", content: `Asset: ${it.symbol}\nAsset class: ${it.asset_class}\n\nGive the monitoring update from current public information.` }], true, 1100, 3, { route: "sweep:track", userId })
      .then((text) => {
        const upd = parseTrackingUpdate(text);
        // A reply we can't read is a failed check: the last good note beats a blank one.
        return { it, upd: upd.update ? upd : null };
      })
      .catch(() => ({ it, upd: null }))
  );
  // Mechanical price bands for the names this user actually holds, off the
  // DB-backed price cache (one fetch per ticker per UTC day, shared across every
  // user and instance) rather than the in-process one, which is cold on most
  // serverless invocations. Free — no model runs — and filed to the ledger the
  // moment it is computed, BEFORE the outcome is known, which is the only order
  // in which a forecast can honestly be graded later.
  const forecasts = await getForecasts(tracked.map((t) => t.symbol), 21, (t) => getCachedSeries(admin, t))
    .catch(orEmpty("sweep:forecasts"));
  await recordForecasts(forecasts).catch((e) => swallowed(`sweep: record forecasts ${userId}`, e));

  // Synthesis runs CONCURRENTLY with the gatherers, reading yesterday's cached
  // headlines — decoupling it from the fresh news fetch keeps the sweep's
  // wall-clock at the slowest single call, not the sum.
  const brief = kept ? null : await within(shared.deadline - Date.now(), generateBrief({
    levels,
    standing,
    calibration,
    movers: mw.movers,
    losers: mw.losers,
    mostActive: mw.mostActive,
    sectors: mw.sectors,
    headlines: (cachedNews ?? []).map((n) => ({ head: n.headline, source: n.source, why: n.why, date: n.created_at })),
    macro: mw.macro,
    themes: themeLabels,
    // Every name they follow, not only tonight's: the brief looks for others.
    tracked: ((items ?? []) as TrackedName[]).slice(0, plan.watchlistMax).map((t) => t.symbol),
    audience: userId === houseUserId() ? "house" : "personal",
    insiders: mw.insiders,
    odds: mw.odds,
    forecasts,
    forecastRecord,
    voices,
    commodities: mw.commodities,
    fx: mw.fx,
    pulse: mw.pulse?.text,
  }, { route: "sweep:brief", userId }, advice)).catch(orNull("sweep:brief"));

  // The brief is saved, filed and delivered before anything else is waited for,
  // so a slow headline search can't cost anyone a finished brief. A reply with no
  // whole idea in it is a failed run, not today's brief: it must not replace the
  // one the reader has.
  let briefSaved = false, delivered: Delivered = kept ? await deliver(admin, s, acct, kept) : { emailed: false, pushed: false };
  if (brief?.items.length) {
    const row: DailyRow = { ...briefToDailyRow(userId, brief), brief_date: new Date().toISOString().slice(0, 10) };
    const { error: dailyErr } = await admin.from("daily_briefs").upsert(row, { onConflict: "user_id,brief_date" });
    if (dailyErr) swallowed(`sweep: daily_briefs ${userId}`, dailyErr);
    else {
      held.hasBrief = true;
      // Calibration: file each actionable call, stamped with the community crowding
      // captured at call time — the same accounting the interactive /api/brief POST
      // does. Additive + idempotent (dedup key). Only once the brief is saved: one
      // that nobody can read must leave nothing on the record.
      try {
        await recordCalls(admin, userId, callsFromBrief(brief.items, mw.pulse?.crowding));
      } catch (e) { swallowed(`sweep: record calls ${userId}`, e); }
      // Atomic replace (delete+insert in one transaction) so a failed insert can't
      // leave the user's feed wiped with nothing to replace it.
      const { error } = await admin.rpc("replace_scout_picks", { p_user: userId, p_kinds: ["opportunity", "brief-intro"], p_rows: briefToRows(userId, brief) });
      if (error) swallowed(`sweep: replace_scout_picks ${userId}`, error);
      else {
        briefSaved = true;
        delivered = await deliver(admin, s, acct, row);
      }
    }
  }

  const byThen = <T,>(work: Promise<T>) => within(sideJobsEnd - Date.now(), work);
  const [themeRes, newsRes, trackResults] = await Promise.all([
    byThen(themeScoutP).catch(orNull("sweep:scout")),
    byThen(newsP).catch(orNull("sweep:news")),
    Promise.all(trackP.map((p, i) => byThen(p).catch(() => ({ it: tracked[i], upd: null })))),
  ]);

  // Rebuild the fresh finds: today's movers, then the theme picks. The last theme
  // picks stay when the search for new ones failed.
  const picks: ScoutInsert[] = [];
  for (const p of moverPicks) picks.push({ user_id: userId, name: p.name, symbol: p.ticker, asset_class: "Equity / Stock", why: p.why, now_catalyst: p.now, check_text: p.check, change_pct: p.change_pct, data_source: mw.movers[0]?.source ?? MARKET_SOURCE, kind: "mover" });
  if (themeRes) for (const p of themeRes.picks) picks.push({ user_id: userId, name: p.name, symbol: p.ticker, asset_class: mapClass(p.cls), why: p.why, now_catalyst: p.now, check_text: p.check, change_pct: null, data_source: null, kind: "theme" });
  if (picks.length || briefSaved) {
    const p_kinds = themeRes?.picks.length || !themeLabels.length ? ["mover", "theme"] : ["mover"];
    const { error } = await admin.rpc("replace_scout_picks", { p_user: userId, p_kinds, p_rows: picks });
    if (error) swallowed(`sweep: fresh finds ${userId}`, error);
  }

  // Refresh the news feed (paraphrased + attributed in the prompt) — atomically.
  if (newsRes && newsRes.items.length) {
    const { error } = await admin.rpc("replace_news", { p_user: userId, p_rows: newsRes.items.map((n) => ({
      headline: n.head, source: n.source, why: n.why,
      symbol: n.ticker, asset_class: n.cls, signal: n.signal, lean: n.lean, recency: n.when,
    })) });
    if (error) swallowed(`sweep: replace_news ${userId}`, error);
  }

  // Persist tracking refreshes.
  const trackWrites = await Promise.all(trackResults.map(({ it, upd }) =>
    upd
      ? admin.from("watchlist").update({ update_text: upd.update, watch_text: upd.watch, lean: upd.lean, lean_reason: upd.leanReason, status: "ok", last_scan_at: new Date().toISOString() }).eq("id", it.id)
      : admin.from("watchlist").update({ status: "error" }).eq("id", it.id)
  ));
  const trackErr = trackWrites.find((w) => w.error)?.error;
  if (trackErr) swallowed(`sweep: watchlist updates ${userId}`, trackErr);

  return { brief: kept ? "kept" : briefSaved ? "saved" : "none", ...delivered };
}

/** Email and push, only for a brief already in the feed the app reads, so a notification never opens onto yesterday's. */
async function deliver(admin: SupabaseClient, s: SettingsRow, acct: CronAccount, row: DailyRow): Promise<Delivered> {
  let emailed = false, pushed = false;
  if (s.brief_email_enabled && hasFeature(acct.plan, "email_brief") && emailEnabled()) {
    try {
      const to = await emailFor(admin, acct);
      if (to) {
        const daily = await briefForEmail(admin, s.user_id, row);
        if (daily.items.length) emailed = await sendBriefEmail(to, daily, dayLabel(row.brief_date), await pricesForEmail(admin, daily));
      }
    } catch (e) { swallowed(`sweep: brief email ${s.user_id}`, e); }
  }
  if (s.push_enabled !== false && hasFeature(acct.plan, "push_alerts")) {
    try {
      pushed = (await notifyUser(s.user_id, { title: "Your brief is ready", body: briefPushBody(row), path: "/", kind: "brief" })) > 0;
    } catch (e) { swallowed(`sweep: brief push ${s.user_id}`, e); }
  }
  return { emailed, pushed };
}
