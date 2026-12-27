// The overnight brain: assembles today's raw signals into one bundle and runs
// the synthesis pass that finds convergent, under-the-radar opportunities.
// Shared by the daily cron sweep and the on-demand /api/brief generator.

import { ask, BULK_MODEL } from "./anthropic";
import type { AiMeta } from "./usage";
import { opportunityBriefPrompt } from "./prompts";
import { parseOpportunities, type OpportunityBrief } from "./parsers";
import type { Mover } from "./movers";
import { macroIsMonthly, type MacroIndicator } from "./macro";
import type { InsiderCluster } from "./insider";
import { isMonthlyLevel, type InstrumentQuote } from "./commodities";
import { resolveInstrument } from "./instruments";
import type { Level, LevelGroup } from "./levels";
import { swallowed } from "./log";
import { isEarlyClose, isTradingDay, marketClock } from "./marketClock";
import { formatPrice } from "./marketTypes";
import type { StandingIdea } from "./standing";
import type { MarketOdds } from "./polymarket";
import type { Forecast } from "./forecast";

export interface SignalBundle {
  movers: Mover[];
  losers?: Mover[];
  mostActive?: Mover[];
  sectors?: { sector: string; changePct: string }[];
  /** `date` is the day we collected it, YYYY-MM-DD. */
  headlines: { head: string; source: string; why: string; date?: string | null }[];
  macro: MacroIndicator[];
  themes: string[];
  tracked: string[];
  /** When this is being written. Decides what "today" and "the last session" are. */
  now?: Date;
  levels?: Level[];                 // daily closes for indices, commodities, FX, coins (lib/levels)
  standing?: StandingIdea[];        // ideas still in front of the reader (lib/standing)
  insiders?: InsiderCluster[];      // real Form 4 clusters via SEC EDGAR
  voices?: string[];                // public commentators the investor follows
  commodities?: InstrumentQuote[];  // FRED commodity levels: used only when `levels` has none
  fx?: InstrumentQuote[];           // FRED FX rates: likewise
  odds?: MarketOdds[];              // prediction-market probabilities (Polymarket)
  forecasts?: Forecast[];           // mechanical price bands (lib/forecast.ts)
  forecastRecord?: string;          // how those bands have actually scored
  pulse?: string;                   // community pulse via Grok/X
  calibration?: string;             // the system's own graded track record memo
  /**
   * "house" when the brief is the shared one every free member reads (the
   * HOUSE_USER_ID account). Its themes and tracked names are the desk's, not the
   * reader's, so the copy must not address anyone's own watchlist.
   */
  audience?: "personal" | "house";
}

// Prices span BTC and a penny stock, so a fixed precision is wrong at one end
// or the other; scale it instead of rounding a $0.42 name to "$0".
const px = (n: number): string =>
  n >= 1000 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toPrecision(3);
const signedPct = (n: number): string => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;

// Split the comma-separated settings.voices column into clean labels.
export function splitVoices(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  return raw.slice(0, 1000).split(",").map((v) => v.trim().slice(0, 40)).filter(Boolean).slice(0, 8);
}

// ---------- dates ----------
//
// Every figure below carries the date it is from. The model repeated what it
// was given: handed a monthly average with "vs prior" beside it and no date, it
// told readers copper had fallen 9.65% "today" for three days running.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const shortDate = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)} ${Number(d.slice(8, 10))}`;
const longDate = (d: string) => `${WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()]}, ${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;
const monthOf = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

// Before the open, the day is described by what will happen in it. "Have not
// opened yet, so nothing has moved" was read as closed: on a trading day, every
// brief written that morning told readers "US markets are closed today".
function calendarBlock(now: Date): string {
  const c = marketClock(now), early = isEarlyClose(c.today);
  const weekend = [0, 6].includes(new Date(`${c.today}T00:00:00Z`).getUTCDay());
  const state = c.isOpen
    ? `US markets are OPEN right now, until ${early ? "1 pm (a short session)" : "4 pm"} New York time. A figure dated ${shortDate(c.today)} is part-way through the session, not a close.`
    : c.lastSession === c.today
      ? "US markets have closed for the day."
      : isTradingDay(c.today)
        ? `Today is a trading day. The session has not started: US markets open at 9:30 am New York time and close ${early ? "early, at 1 pm" : "at 4 pm"}. The latest prices are from the last completed session.`
        : `US markets are CLOSED today (${weekend ? "weekend" : "exchange holiday"}), so nothing has moved "today".`;
  return `CALENDAR\n- Today: ${longDate(c.today)} (New York)\n- ${state}\n- Last completed session: ${longDate(c.lastSession)}`;
}

const GROUPS: [LevelGroup, string][] = [["market", "US MARKET"], ["commodity", "COMMODITIES"], ["fx", "CURRENCIES"], ["crypto", "CRYPTO"]];

/**
 * "+0.3%" as "up 0.3%". The model repeats the framing it is given: handed the
 * bare sign beside a headline about gold's three-week low, it wrote that gold
 * had slipped.
 */
const inWords = (move: string): string =>
  !/[1-9]/.test(move) ? "unchanged" : /^[−-]/.test(move) ? `down ${move.slice(1)}` : `up ${move.replace(/^\+/, "")}`;

function levelBlocks(levels: Level[]): string[] {
  return GROUPS.flatMap(([group, title]) => {
    const rows = levels.filter((l) => l.group === group);
    if (!rows.length) return [];
    return [`${title} (daily closes; symbol to use in brackets):\n` + rows.map((l) =>
      `- ${l.label} (${l.symbol}): ${l.value} at the ${shortDate(l.asOf)} close${l.session ? `, ${inWords(l.session)} on that session` : ""}${l.month ? `, ${inWords(l.month)} over the past month` : ""}`).join("\n")];
  });
}

/** FRED's readings, for when the daily tape is unavailable. Late, so the date leads; monthly, so it says so. */
function fredBlock(title: string, rows: InstrumentQuote[]): string {
  return `${title} (via FRED; published late, so these are NOT today's levels):\n` + rows.map((q) => isMonthlyLevel(q.key)
    ? `- ${q.label}: ${q.value}${q.unit}, MONTHLY AVERAGE for ${monthOf(q.asOf)}${q.changePct ? ` (${q.changePct} from the month before; this is not a one-day move)` : ""}`
    : `- ${q.label}: ${q.value}${q.unit} on ${shortDate(q.asOf)}${q.changePct ? ` (${q.changePct} from the reading before it)` : ""}`).join("\n");
}

function macroLine(m: MacroIndicator): string {
  const change = m.change == null ? "" : `${m.change >= 0 ? "+" : ""}${m.change.toFixed(2)}`;
  return macroIsMonthly(m.key)
    ? `- ${m.label}: ${m.value}${m.unit} for ${monthOf(m.asOf)} (monthly figure${change ? `; ${change} from the month before` : ""})`
    : `- ${m.label}: ${m.value}${m.unit} on ${shortDate(m.asOf)}${change ? ` (${change} from the reading before it)` : ""}`;
}

/** A list of movers under one heading. The session is stated once when they all share it. */
function moversBlock(title: string, rows: Mover[]): string {
  const days = [...new Set(rows.map((m) => m.asOf ?? ""))];
  const when = days.length === 1 && days[0] ? `session of ${shortDate(days[0])}` : "latest session; the provider gave no date";
  return `${title} (${when}; ordinary US shares over $5 with real volume):\n` + rows.map((m) =>
    `- ${m.ticker}${m.name ? ` (${m.name})` : ""}: ${m.changePct}${m.price ? ` to $${m.price}` : ""}${days.length > 1 && m.asOf ? ` on ${shortDate(m.asOf)}` : ""}`).join("\n");
}

function standingBlock(ideas: StandingIdea[]): string {
  return "LAST BRIEF (ideas the reader has already seen. For each, keep it only if something changed and say what, change the call and say why, or leave it out without mentioning it):\n"
    + ideas.map((o) => `- ${o.name}${o.ticker ? ` (${o.ticker})` : ""}: ${o.verb || "no call"}, ${o.run ? `in your briefs since ${shortDate(o.firstFlagged)} (${o.run} in a row)` : `last in your briefs on ${shortDate(o.firstFlagged)}`}${o.since != null && o.asOf ? `; price ${inWords(signedPct(o.since))} since then, to the ${shortDate(o.asOf)} close` : ""}${o.kill ? `. Kill: ${o.kill}` : ""}${o.broken ? `. THE READER WAS TOLD ON ${shortDate(o.broken.date)} THAT THIS HAPPENED, so leave the idea out, or say what happened and why it still holds: ${o.broken.why}` : ""}`).join("\n");
}

export function buildSignalBundle(b: SignalBundle): string {
  const parts: string[] = [calendarBlock(b.now ?? new Date())];
  if (b.standing?.length) parts.push(standingBlock(b.standing));
  if (b.movers.length) parts.push(moversBlock("GAINERS", b.movers));
  if (b.losers?.length) parts.push(moversBlock("DECLINERS", b.losers));
  if (b.mostActive?.length) parts.push(moversBlock("MOST TRADED", b.mostActive));
  if (b.sectors?.length) parts.push("SECTORS (latest session; the provider gave no date):\n" + b.sectors.map((x) => `- ${x.sector}: ${x.changePct}`).join("\n"));
  const levels = b.levels ?? [];
  parts.push(...levelBlocks(levels));
  // One source per group: two copper prices in different units, a month apart, is how the mistake started.
  if (b.commodities?.length && !levels.some((l) => l.group === "commodity")) parts.push(fredBlock("COMMODITIES", b.commodities));
  if (b.fx?.length && !levels.some((l) => l.group === "fx")) parts.push(fredBlock("CURRENCIES", b.fx));
  if (b.headlines.length) parts.push("CURRENT HEADLINES (paraphrased, attributed):\n" + b.headlines.slice(0, 10).map((n) => `- ${n.head} (${n.source}${n.date ? `, seen ${shortDate(n.date.slice(0, 10))}` : ""})${n.why ? " — " + n.why : ""}`).join("\n"));
  if (b.macro.length) parts.push("MACRO DATA (via FRED):\n" + b.macro.map(macroLine).join("\n"));
  if (b.odds?.length) parts.push("PREDICTION MARKET ODDS (real money staked on Polymarket — a market-implied probability, INDEPENDENT of price and news; treat a crowded consensus as already priced):\n" + b.odds.map((o) => `- ${o.topic}: ${o.probability}% — "${o.question}"${o.endsAt ? ` (resolves ${o.endsAt})` : ""}, $${Math.round(o.volume).toLocaleString()} staked`).join("\n"));
  // The null hypothesis, stated out loud.
  //
  // A drift band is not a view and must never be read as one — it is what the
  // price does if NOTHING happens. Its value is as a yardstick: a target inside
  // the band forecasts nothing, and one outside it has to name the thing doing
  // the extra work. Without this, "+40% in three weeks" and "+3% in three
  // weeks" read identically in a brief, though one is a routine move and the
  // other is four standard deviations.
  if (b.forecasts?.length) parts.push("MECHANICAL PRICE BANDS (computed from realised daily returns — a random-walk-with-drift baseline, NOT a view and NOT a recommendation. This is the range the name covers on its own volatility if no catalyst lands. Use it as a yardstick: if your target sits INSIDE the band you are forecasting nothing, and if it sits outside, say explicitly what does the extra work):\n" + b.forecasts.map((f) => {
    // The yen and an index are not dollar prices, and "HG=F" is copper.
    const ins = resolveInstrument(f.symbol), $ = (n: number) => (ins?.unit === "" ? formatPrice(n, "", ins.decimals) : `$${px(n)}`);
    return `- ${ins?.label ?? f.symbol}: ${$(f.base)} on ${f.baseDate} → ${f.horizonDays}-session central ${$(f.expected)} (${signedPct((f.expected / f.base - 1) * 100)}), 80% band ${$(f.lo)}–${$(f.hi)} [drift ${signedPct(f.driftAnnualPct)}/yr, vol ${f.volAnnualPct.toFixed(0)}%/yr]`;
  }).join("\n"));
  if (b.forecastRecord) parts.push(b.forecastRecord);
  if (b.insiders?.length) parts.push("INSIDER FILING CLUSTERS (real, from SEC EDGAR Form 4 filings over the last few trading days — clustered open-market BUYING is the notable signal; sampled counts, not totals):\n" + b.insiders.map((i) => `- ${i.company} (${i.ticker}): ${i.filings} filings; sampled filings show ${i.buys} open-market buy${i.buys === 1 ? "" : "s"}, ${i.sells} sale${i.sells === 1 ? "" : "s"}`).join("\n"));
  if (b.voices?.length) parts.push("TRACKED VOICES (public commentators the investor follows): " + b.voices.join(", "));
  if (b.pulse) parts.push("COMMUNITY PULSE (live X via Grok — noisy, contrarian at extremes; a HOT name is already crowded):\n" + b.pulse);
  if (b.calibration) parts.push("YOUR CALIBRATION (measured from your own graded past calls — correct for these biases):\n" + b.calibration);
  if (b.themes.length) parts.push("INVESTOR THEMES: " + b.themes.join("; "));
  if (b.tracked.length) parts.push("ALREADY TRACKED (prefer other names): " + b.tracked.join(", "));
  if (b.audience === "house") parts.push("AUDIENCE: this brief is published to EVERY free member of Bacon. They did not choose the themes or names above — those are the desk's own. Write for a general reader: never say \"your watchlist\", \"your themes\", \"names you track\" or similar; if they matter, call them \"the desk's themes\" or \"names on the desk's radar\".");
  parts.push("Write today's brief from these signals.");
  return parts.join("\n\n");
}

export async function generateBrief(bundle: SignalBundle, meta?: AiMeta, advice = false): Promise<OpportunityBrief> {
  // 2 searches, on the cheap model. Two rounds of measurement got here.
  //
  // First: search count drove INPUT cost super-linearly, because each result was
  // re-read on every later turn — 6 -> 3 took the brief from ~82k input tokens
  // to ~1.6k once caching landed alongside it.
  //
  // Then the shape of the bill changed. Dynamic-filtering search runs code per
  // turn, so output rose 2,105 -> 3,712 tokens, and output bills at 5x input.
  // Turns are now the expensive axis and the search fee is the small part, which
  // is why this drops to 2 rather than stopping at 3.
  //
  // The model is BULK_MODEL for the same reason: nobody waits on the nightly
  // brief, and its output is a delimited format the parser consumes, not prose a
  // person reads — so the frontier model buys little here and costs 3x.
  const text = await ask(opportunityBriefPrompt(advice), [{ role: "user", content: buildSignalBundle(bundle) }], true, BRIEF_MAX_TOKENS, 2, meta, BULK_MODEL);
  return readBriefOutput(text);
}

/**
 * Room for five full ideas and the searches before them. At 1,800 tokens 40% of
 * briefs were cut off inside their last idea. The bulk model's output costs
 * $0.50 per million tokens, so the headroom is a fraction of a cent.
 */
export const BRIEF_MAX_TOKENS = 4000;

/** Parse, and leave a trace when the output still ran out of room: that is the cap being wrong, not the day being quiet. */
export function readBriefOutput(text: string): OpportunityBrief {
  const brief = parseOpportunities(text);
  if (brief.truncated) swallowed("brief: output ended inside its last idea, which was dropped", `${brief.items.length} kept, ${text.length} characters`);
  return brief;
}

// Track-record storage: one daily_briefs row per user per day. Items are the
// brief's opportunities; a later review pass appends outcome/verdict per item.
export interface StoredBriefItem {
  name: string; ticker: string; cls: string; horizon: string;
  thesis: string; signals: string; checks: string;
  action?: string; target?: string;   // the call + est. over the same horizon
  entry?: string; stop?: string; size?: string;  // advice mode only
  outcome?: string; verdict?: string; // played-out | developing | faded | invalidated
}

export function briefToDailyRow(userId: string, brief: OpportunityBrief) {
  const items: StoredBriefItem[] = brief.items.map((o) => ({
    name: o.name, ticker: o.ticker, cls: o.cls, horizon: o.horizon,
    thesis: o.thesis, signals: o.signals, action: o.action, target: o.target,
    entry: o.entry || undefined, stop: o.stop || undefined, size: o.size || undefined,
    checks: [o.confirm && `Confirm: ${o.confirm}`, o.kill && `Kill: ${o.kill}`].filter(Boolean).join(" · "),
  }));
  // This row is upserted, so everything said about an earlier brief of the same
  // day is reset: when it was written, and how its ideas were doing.
  return { user_id: userId, intro: brief.intro ?? "", caveat: brief.caveat ?? "", items, created_at: new Date().toISOString(), kill_alert: null, roi: null, reviewed_at: null };
}

// Storage mapping (zero-migration: rides the existing scout_picks table).
// kind='opportunity' rows carry items; one kind='brief-intro' row carries the
// intro + caveat so the cockpit can render the day's story.
export function briefToRows(userId: string, brief: OpportunityBrief) {
  const rows: Array<Record<string, unknown>> = brief.items.map((o) => ({
    user_id: userId,
    name: o.name,
    symbol: o.ticker,
    asset_class: o.cls,
    why: o.thesis,
    now_catalyst: o.signals,
    check_text: [o.confirm && `Confirm: ${o.confirm}`, o.kill && `Kill: ${o.kill}`].filter(Boolean).join(" · "),
    action: o.action || null,
    target: o.target || null,
    change_pct: null,
    data_source: o.horizon || null, // horizon rides the free-text source column
    kind: "opportunity",
  }));
  if (brief.intro || brief.caveat) {
    rows.push({ user_id: userId, name: "__brief__", symbol: "—", asset_class: "—", why: brief.intro ?? "", now_catalyst: "", check_text: brief.caveat ?? "", change_pct: null, data_source: null, kind: "brief-intro" });
  }
  return rows;
}
