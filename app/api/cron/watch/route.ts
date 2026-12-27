import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCronRequest } from "@/lib/cronAuth";
import { askCheap } from "@/lib/ai";
import { dayLabel } from "@/lib/marketClock";
import { swallowed } from "@/lib/log";
import { killWatchPrompt } from "@/lib/prompts";
import { parseKillWatch } from "@/lib/parsers";
import { gradeCalls } from "@/lib/calls";
import { gradeForecasts } from "@/lib/forecastRecord";
import type { DailySeries } from "@/lib/market";
import { getCachedSeriesMany } from "@/lib/priceCache";
import { sendKillAlertEmail, emailEnabled } from "@/lib/email";
import { withGradedSymbol } from "@/lib/gradedSymbol";
import { notifyUser } from "@/lib/push";
import { alertOn } from "@/lib/standing";
import { allSettings, emailFor, entitled, hasFeature, houseUserId, killPushMessage, loadCronAccounts, mapPool, within, type CronAccount } from "../_lib/accounts";
import { brokenIdeas, ideaLabel, ideasToWatch, type OpenCall, type WatchedBrief } from "../_lib/killWatch";
import { checkCloses, symbolsIn } from "../_lib/priceKill";

export const maxDuration = 300;

// Behaviour events older than this are deleted nightly. Comfortably past the
// console's widest range (365 days is its ceiling, 90 its default view), so
// pruning never removes something the operator can still ask for.
const RETENTION_DAYS = 400;
// The billing-webhook idempotency ledger only has to outlive the providers'
// retry windows (Stripe: 3 days; RevenueCat: hours).
const BILLING_EVENTS_RETENTION_DAYS = 90;

/** Briefs up to this old are watched. Ideas that have left the latest one, only while their call is open. */
const WATCH_DAYS = 30;
/** An alert this recent isn't sent again. A fortnight is also how long a repeated idea counts as the same one (lib/recordStats). */
const TOLD_DAYS = 14;
/**
 * Stop STARTING members past this point. The last one still has its reply, email
 * and push to come before the run is killed at 300 s, and an alert that is saved
 * but not sent is never sent.
 */
const START_BUDGET_MS = 210_000;
/** The longest one member's check may take. */
const REPLY_MS = 60_000;

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

// Kill-condition watcher (daily cron, protected by CRON_SECRET). For each user
// who opted in AND whose plan includes `kill_watch`, re-checks the still-open
// ideas of their recent briefs against their KILL conditions using live web
// search, and writes any triggers back onto the brief (surfaced in-app on the
// Record tab) + optionally emails / pushes them. This operationalizes the
// falsification discipline: a flagged kill isn't just a note, it comes and
// finds you. The house account is watched too (its brief is the free tier's).
//
// Grading runs first and for EVERY account, whatever the plan: it is
// deterministic arithmetic (no model), and the public record depends on it.
export async function GET(req: Request) {
  if (!isCronRequest(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const started = Date.now();
  const admin = createAdminClient();
  const house = houseUserId();

  // Calibration grading rides the daily watch cron: deterministic math against
  // real prices + SPY — no model grades its own homework.
  const grading = await gradeCalls(admin).catch((e) => { swallowed("watch: grade calls", e); return { graded: 0, finalized: 0, healed: 0, voided: 0 }; });
  // Same discipline, applied to the mechanical price bands: every forecast whose
  // horizon has lapsed is scored against the realised close and against the
  // "no change" benchmark it has to beat. Reported so the run says how much of
  // the ledger it settled.
  const { graded: forecastsGraded } = await gradeForecasts(admin).catch((e) => { swallowed("watch: grade forecasts", e); return { graded: 0 }; });

  // Behaviour-ledger retention. `user_events` gains a row per view and is the
  // highest-volume table in the schema by design, with nothing else pruning it.
  // The console never looks past a 365-day window, so anything older is dead
  // weight. Rides this cron rather than the sweep because the sweep returns
  // early when no user is due, and housekeeping shouldn't depend on that.
  // `count` rather than `.select()`: the point of a prune is that the row set
  // can be large, and returning every deleted id would be the one query that
  // scales with exactly the thing being cleaned up.
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString();
  let pruned = 0;
  try {
    const { count } = await admin.from("user_events").delete({ count: "exact" }).lt("created_at", cutoff);
    pruned = count ?? 0;
  } catch { /* housekeeping is best-effort; never fail the watch run over it */ }
  try {
    const billingCutoff = new Date(Date.now() - BILLING_EVENTS_RETENTION_DAYS * 86_400_000).toISOString();
    await admin.from("billing_events").delete().lt("received_at", billingCutoff);
  } catch { /* table may not exist yet */ }

  const { rows: chose, error: settingsErr } = await allSettings<WatchSettings>(admin, "watch");
  if (settingsErr) swallowed("watch: settings", settingsErr);
  // The shared brief is every free member's, so its ideas are checked whatever
  // the house account's own switches say. With them off, nobody is messaged.
  const optedIn = !house || chose.some((u) => u.user_id === house) ? chose : [...chose, { user_id: house, brief_email_enabled: false, push_enabled: false }];
  if (!optedIn.length) return NextResponse.json({ ok: true, watched: 0, alerts: 0, pruned, forecastsGraded, ...grading });

  const { accounts, via } = await loadCronAccounts(admin, optedIn.map((u) => u.user_id));
  const members = optedIn.filter((u) => entitled(accounts.get(u.user_id), "kill_watch", house));
  const unentitled = optedIn.length - members.length;
  if (!members.length) return NextResponse.json({ ok: true, watched: 0, alerts: 0, unentitled, pruned, forecastsGraded, ...grading, via });

  // A run can only check so many members, so each night starts somewhere else in
  // the list. Steps of the golden ratio land far from every recent start, so
  // nobody waits long, however many fit. The house goes first every night: its
  // brief is the one every free member reads.
  const from = Math.floor(((Math.floor(started / 86_400_000) * 0.618034) % 1) * members.length);
  const users = [...members.slice(from), ...members.slice(0, from)].sort((a, b) => Number(b.user_id === house) - Number(a.user_id === house));
  let deferred = 0;

  // Per-user kill-condition check. Isolated + returns counts so it can run with
  // bounded concurrency instead of serializing every user's web-search ask()
  // under the 300s ceiling (which dropped the tail's checks — the whole point of
  // the watcher is that a triggered kill comes and finds you).
  const watchUser = async (u: WatchSettings): Promise<{ watched: number; alerts: number; pushed: number }> => {
    const none = { watched: 0, alerts: 0, pushed: 0 };
    if (Date.now() - started > START_BUDGET_MS) { deferred++; return none; }
    const acct = accounts.get(u.user_id) as CronAccount;
    try {
      const [{ data: rows, error: readErr }, open] = await Promise.all([
        admin.from("daily_briefs").select("id,brief_date,items,kill_alert").eq("user_id", u.user_id).gte("brief_date", daysAgo(WATCH_DAYS)).order("brief_date", { ascending: false }),
        withGradedSymbol<OpenCall[]>((col) => admin.from("calls").select(`instrument${col ? ",graded_symbol" : ""}`)
          .eq("user_id", u.user_id).is("graded_at", null).gte("horizon_date", daysAgo(0)).limit(1000) as unknown as PromiseLike<{ data: OpenCall[] | null; error: null }>),
      ]);
      if (readErr) throw readErr;
      if (open.error) swallowed(`watch: open calls ${u.user_id}`, open.error);   // the latest brief is still checked
      const briefs = (rows ?? []) as WatchedBrief[];
      const ideas = ideasToWatch(briefs, open.data ?? []);
      if (!ideas.length) return none;

      // A level is a question about a number we hold. Only the rest is asked.
      const symbols = symbolsIn(ideas);
      const series = symbols.length ? await getCachedSeriesMany(admin, symbols).catch((e) => { swallowed(`watch: prices ${u.user_id}`, e); return new Map<string, DailySeries>(); }) : new Map<string, DailySeries>();
      const closes = checkCloses(ideas, series), asked = closes.ask.map((q) => q.idea);
      const listing = closes.ask.map(({ idea: o, known }, i) => `${i + 1}. ${o.name} (${o.ticker || "—"}) — flagged ${o.brief.brief_date} — thesis: ${o.thesis} — ${o.checks}${known}`).join("\n");
      // askCheap, not ask. This is the same shape of job as sweep:track — read
      // current public information about a named position and report whether a
      // stated condition has triggered — and that runs on Gemini for $0.0006.
      // This route was running the identical judgement on Sonnet at $0.208, 350x
      // more, and had quietly become 35% of the entire bill on 7 calls a week.
      // askCheap keeps the quality floor: a short or degenerate reply falls
      // through to Claude, now on the bulk model rather than the frontier one.
      // What the closes proved goes out whether or not the rest gets an answer.
      let unanswered = false;
      const text = !asked.length ? "" : await within(REPLY_MS, askCheap(
        killWatchPrompt("the dates given"),
        [{ role: "user", content: `Opportunities & their kill conditions:\n${listing}\n\nCheck whether any kill condition has triggered.` }],
        // Governs the Claude fallback only — askGemini takes no search cap. 2,
        // matching the brief: turns drive output, and output is 5x input.
        true, 1000, 2,
        { route: "watch", userId: u.user_id },
      )).catch((e) => { unanswered = true; swallowed(`watch: no answer ${u.user_id}`, e); return ""; });
      const { items: answers, note } = parseKillWatch(text);
      const said = brokenIdeas(answers, asked);
      if (said.length < answers.length) swallowed(`watch: ${answers.length - said.length} answer(s) not used ${u.user_id}`, answers.map((a) => a.ticker).join(", "));
      const found = [...closes.broken, ...said].map(({ idea, why }) => ({ idea, alert: { ticker: ideaLabel(idea), name: idea.name, why } }));

      // Each alert goes on the brief that carried the idea. The latest brief's is
      // written or cleared every night, so stale triggers don't linger; an older
      // one only ever gains alerts, because it is asked about until it has one. With
      // no answer tonight the latest only gains too: nobody said last night's are over.
      const at = new Date().toISOString(), saved = new Set<WatchedBrief>();
      for (const brief of briefs) {
        const latest = brief === briefs[0] && !unanswered, items = found.filter((b) => b.idea.brief === brief).map((b) => b.alert);
        if (!latest && !items.length) continue;
        // `at` is when the newest alert was found, so an earlier one takes its own date along.
        const before = latest ? null : brief.kill_alert as { at?: string; items?: unknown } | null;
        const earlier = Array.isArray(before?.items) ? before.items.filter((k) => !items.some((i) => i.ticker === k?.ticker)).map((k) => ({ at: before.at, ...k })) : [];
        const { error: saveErr } = await admin.from("daily_briefs").update({ kill_alert: items.length ? { at, note, items: [...earlier, ...items] } : null }).eq("id", brief.id);
        if (saveErr) swallowed(`watch: save kill_alert ${u.user_id}`, saveErr);
        else saved.add(brief);
      }
      // One that couldn't be saved has nothing to point a notification at. It is found again tomorrow.
      const broken = found.filter((b) => saved.has(b.idea.brief));

      // Tell the member only what is NEW: a broken idea can stand in tomorrow's
      // brief too, and one event is one message. `briefs` still holds the alerts
      // as they were before this run.
      const fresh = broken.filter(({ idea }) => !briefs.some((b) => (alertOn(b, idea)?.date ?? "") >= daysAgo(TOLD_DAYS))).map((b) => b.alert);
      if (fresh.length && u.brief_email_enabled && hasFeature(acct.plan, "email_brief") && emailEnabled()) {
        try {
          const to = await emailFor(admin, acct);
          if (to && !(await sendKillAlertEmail(to, fresh, dayLabel(daysAgo(0))))) swallowed(`watch: kill email ${u.user_id}`, "not sent");
        } catch (e) { swallowed(`watch: kill email ${u.user_id}`, e); }
      }
      let pushed = 0;
      if (fresh.length && u.push_enabled !== false && hasFeature(acct.plan, "push_alerts")) {
        try {
          const { title, body } = killPushMessage(fresh);
          pushed = (await notifyUser(u.user_id, { title, body, path: "/track-record", kind: "kill" })) > 0 ? 1 : 0;
        } catch (e) { swallowed(`watch: kill push ${u.user_id}`, e); }
      }
      return { watched: unanswered ? 0 : 1, alerts: broken.length, pushed };
    } catch (err) {
      // Reported, not swallowed: this route just changed providers, so a new
      // failure mode here should not look like "no ideas had a kill condition".
      swallowed(`watch: user ${u.user_id}`, err);
      return none;
    }
  };

  let watched = 0, alertCount = 0, pushed = 0;
  const results = await mapPool(users, 3, watchUser);
  for (const r of results) { watched += r.watched; alertCount += r.alerts; pushed += r.pushed; }
  if (deferred) console.error(`[watch] time budget reached — ${deferred} member(s) left for tomorrow`);
  return NextResponse.json({ ok: true, watched, alerts: alertCount, pushed, unentitled, deferred, pruned, forecastsGraded, ...grading, via });
}

interface WatchSettings {
  user_id: string;
  brief_email_enabled: boolean | null;
  push_enabled?: boolean | null;
}
