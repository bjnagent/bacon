// Market-wide signal snapshot cache. The daily brief's slow part is the fan-out
// of external fetches (Yahoo or Alpha Vantage movers, sectors, FRED macro and
// commodity/FX, SEC EDGAR insiders) — all MARKET-WIDE, identical for every user. This caches
// them in one row per day so Sweep-now and the nightly cron reuse them instead
// of refetching on every cold serverless instance. The user-specific parts of a
// brief (themes, watchlist, news, voices) stay live — they're cheap DB reads.

import type { SupabaseClient } from "@supabase/supabase-js";
import { getMarketSignals, getSectorPerformance } from "./market";
import { pickMovers, type MarketSignals, type Mover } from "./movers";
import { getMacroSnapshot, type MacroIndicator } from "./macro";
import { getCommodityFxSignals, type InstrumentQuote } from "./commodities";
import { getMarketOdds, type MarketOdds } from "./polymarket";
import { getInsiderClusters, type InsiderCluster } from "./insider";
import { communityPulse, grokEnabled } from "./grok";

export interface MarketWide {
  movers: Mover[]; losers: Mover[]; mostActive: Mover[];
  sectors: { sector: string; changePct: string }[];
  macro: MacroIndicator[];
  commodities: InstrumentQuote[]; fx: InstrumentQuote[];
  insiders: InsiderCluster[];
  odds?: MarketOdds[];   // prediction-market probabilities (Polymarket)
  // Community pulse via Grok/X (null when XAI_API_KEY unset): prompt-grounding
  // text + per-ticker crowding used to stamp calls for the calibration loop.
  pulse?: { text: string; crowding: Record<string, string> } | null;
}

const today = () => new Date().toISOString().slice(0, 10);

// Today's cached bundle, or null if none / not yet written. A bundle counts as
// present only if it carries the expected shape (guards against a `{}` default).
export async function readMarketWide(read: SupabaseClient): Promise<MarketWide | null> {
  try {
    const { data } = await read.from("market_snapshots").select("bundle").eq("snap_date", today()).maybeSingle();
    const b = data?.bundle as MarketWide | undefined;
    // Require real content: an ALL-empty bundle (providers were down / rate-limited
    // when it was written) must be treated as absent, or it poisons every reader's
    // brief for the rest of the UTC day even after providers recover.
    if (b && Array.isArray(b.movers) && Array.isArray(b.macro) && (b.movers.length > 0 || b.macro.length > 0)) {
      // Filtered again on the way out: a bundle written earlier today by the
      // previous release still holds the raw list, warrants and all.
      const m = pickMovers({ gainers: b.movers, losers: b.losers ?? [], mostActive: b.mostActive ?? [] }, 8);
      return { ...b, movers: m.gainers, losers: m.losers, mostActive: m.mostActive };
    }
  } catch { /* table missing or unreadable → treat as cold */ }
  return null;
}

// Fetch every market-wide signal live. Each source degrades to empty on failure
// so one bad provider never sinks the brief. `insiderDeadlineMs` bounds the SEC
// fan-out on the interactive path (it can be slow cold); background callers pass
// a larger budget.
export async function fetchMarketWide(insiderDeadlineMs = 8000): Promise<MarketWide> {
  const withDeadline = <T,>(p: Promise<T>, ms: number, fallback: T) =>
    Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
  const [signals, sectors, macro, commodityFx, insiders, odds] = await Promise.all([
    getMarketSignals(8).catch((): MarketSignals => ({ gainers: [], losers: [], mostActive: [] })),
    getSectorPerformance().catch(() => [] as MarketWide["sectors"]),
    getMacroSnapshot().catch(() => [] as MacroIndicator[]),
    getCommodityFxSignals().catch(() => ({ commodities: [] as InstrumentQuote[], fx: [] as InstrumentQuote[] })),
    withDeadline(getInsiderClusters().catch(() => [] as InsiderCluster[]), insiderDeadlineMs, [] as InsiderCluster[]),
    // Secondary signal: never allowed to delay or fail the snapshot.
    getMarketOdds().catch(() => [] as MarketOdds[]),
  ]);
  // Community pulse rides on the day's most visible tickers (needs the movers,
  // so it runs after the parallel fan-out). One Grok call per day, shared.
  let pulse: MarketWide["pulse"] = null;
  if (grokEnabled()) {
    const tickers = [...signals.gainers, ...signals.mostActive].map((m) => m.ticker).filter(Boolean).slice(0, 10);
    // No userId: the day's snapshot is fetched once and shared by every user,
    // so it meters as a system cost rather than being charged to whoever
    // happened to trigger the fetch.
    const p = await communityPulse(tickers, "US markets today", undefined, { route: "snapshot" }).catch(() => null);
    if (p) pulse = { text: p.text, crowding: Object.fromEntries(p.crowding) };
  }
  return {
    movers: signals.gainers, losers: signals.losers, mostActive: signals.mostActive,
    sectors, macro, commodities: commodityFx.commodities, fx: commodityFx.fx, insiders, odds, pulse,
  };
}

// Persist today's bundle (service-role/admin client — RLS makes snapshots
// read-only to normal clients). Best-effort: a failed write just means the next
// reader fetches live again.
export async function cacheMarketWide(admin: SupabaseClient, bundle: MarketWide): Promise<void> {
  // Don't persist an all-empty bundle — caching a "providers were down" result
  // would serve emptiness to everyone until tomorrow. Let the next reader retry.
  if (!bundle.movers.length && !bundle.macro.length && !bundle.commodities.length && !bundle.insiders.length) return;
  try { await admin.from("market_snapshots").upsert({ snap_date: today(), bundle, updated_at: new Date().toISOString() }); }
  catch { /* cache is an optimization, never a requirement */ }
}
