import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "./supabase/admin";
import { getDailySeries, finishedBars, type DailySeries, type DailyBar } from "./market";
import { pricedSymbol } from "./instruments";
import { lastFinishedBar } from "./marketClock";
import { mapPool } from "./pool";
import { swallowed } from "./log";

// Shared, DB-backed price cache in front of the multi-source fetch: one row per
// provider symbol, read by every user and serverless instance.
//
// A cached series is good until a session has CLOSED that it doesn't contain.
// It used to be good "until the next UTC day", which failed in both directions:
// the first request after midnight UTC refetched before anything new existed,
// and then pinned the previous close through the whole next evening.
//
// Prices never go missing because a refetch did. When the providers fail, the
// bars we already hold are served with their own (older) dates on them, and
// every screen labels a price from its date.
//
// Read via the caller's (authenticated) client; write-through via the service
// role, since RLS makes ticker_series read-only to normal clients.

/** A provider that hasn't published the newest close yet is asked again no sooner than this. */
const RETRY_LAGGING_MS = 20 * 60 * 1000;
/** After a failed refetch, serve what we hold (if anything) for this long before trying again. */
const RETRY_FAILED_MS = 5 * 60 * 1000;
/** How long to take "no such symbol" for an answer, for a name we never had a price for. */
const RETRY_UNKNOWN_MS = 3 * 60 * 60 * 1000;
/** How long to leave a market alone that published nothing when it should have: most likely a holiday there. */
const RETRY_HOLIDAY_MS = 6 * 60 * 60 * 1000;
/** Later than this after a close, "nothing new" no longer means "not published yet". */
const PUBLISHED_BY_MS = 60 * 60 * 1000;
/** Exchanges abroad and their indices, futures and FX: lib/marketClock knows their weekends but not their holidays. */
const holidaysUnknown = (ticker: string) => /\.|=[XF]$|^\^(N225|HSI|FTSE|GDAXI|STOXX50E|KS11)$/.test(ticker);
const MAX_REMEMBERED = 2000;
const retryAt = new Map<string, number>();
const leaveFor = (ticker: string, ms: number) => {
  if (retryAt.size >= MAX_REMEMBERED) retryAt.clear();
  retryAt.set(ticker, Date.now() + ms);
};

interface Row { ticker: string; bars: DailyBar[]; fetched_at: string }

const valid = (r: Row | null | undefined): DailyBar[] => (r && Array.isArray(r.bars) ? r.bars : []);

/**
 * Can this cached row answer as it stands? Exported for tests.
 *
 * Yes when it holds the newest finished session, or was fetched moments ago (so
 * asking again wouldn't help). A row that doesn't reach back to `since` is
 * refetched — unless it was only just fetched, in which case the name simply
 * has no older history. Where we don't know the holidays, a close that never
 * came is waited on for hours rather than asked for all day.
 */
export function isCurrent(bars: DailyBar[], fetchedAt: string | null | undefined, ticker: string, since?: string, now = new Date()): boolean {
  if (!bars.length) return false;
  const fetched = Date.parse(String(fetchedAt ?? ""));
  const age = Number.isFinite(fetched) ? now.getTime() - fetched : Infinity;
  if (age < RETRY_LAGGING_MS) return true;
  if (since && bars[bars.length - 1].date > since) return false;
  const last = lastFinishedBar(ticker, now);
  return bars[0].date >= last
    || (holidaysUnknown(ticker) && age < RETRY_HOLIDAY_MS && lastFinishedBar(ticker, new Date(fetched - PUBLISHED_BY_MS)) === last);
}

async function resolveRow(ticker: string, row: Row | null, since?: string): Promise<DailySeries | null> {
  // Rows written before in-progress bars were filtered can still hold one.
  const held = finishedBars(valid(row), ticker);
  if (isCurrent(held, row?.fetched_at, ticker, since)) return { ticker, bars: held };
  const heldOnly = held.length ? { ticker, bars: held } : null;
  if (Date.now() < (retryAt.get(ticker) ?? 0)) return heldOnly;

  let fresh: DailySeries | null = null;
  try {
    fresh = await getDailySeries(ticker, since);
  } catch (err) {
    leaveFor(ticker, RETRY_FAILED_MS);
    if (!heldOnly) throw err;
    swallowed(`prices: refetch ${ticker}, serving ${held[0].date}`, err);
    return heldOnly;
  }
  // Nothing, or a series that stops before ours does: not an improvement. A name
  // we hold prices for is real, so "no such symbol" is only believed for the rest.
  if (!fresh?.bars.length || (held.length > 0 && fresh.bars[0].date < held[0].date)) {
    leaveFor(ticker, fresh || heldOnly ? RETRY_FAILED_MS : RETRY_UNKNOWN_MS);
    return heldOnly;
  }
  retryAt.delete(ticker);
  // With no newer close the provider's two-year window comes back shorter than
  // what we hold. Keep ours, but save that we asked.
  const bars = fresh.bars[0].date === held[0]?.date && fresh.bars.length < held.length ? held : fresh.bars;
  try { await createAdminClient().from("ticker_series").upsert({ ticker, bars, fetched_at: new Date().toISOString() }); }
  catch { /* cache write is best-effort */ }
  return { ticker, bars };
}

/** One series. `raw` may be anything lib/instruments can read; what it can't name is never priced. */
export async function getCachedSeries(read: SupabaseClient, raw: string, since?: string): Promise<DailySeries | null> {
  const ticker = pricedSymbol(raw);
  if (!ticker) return null;
  let row: Row | null = null;
  try {
    const { data } = await read.from("ticker_series").select("ticker,bars,fetched_at").eq("ticker", ticker).maybeSingle();
    row = data as Row | null;
  } catch { /* table missing / unreadable → fall through to a live fetch */ }
  return resolveRow(ticker, row, since);
}

/**
 * Many series in one read, then bounded refetches for whatever is out of date.
 * Independent per symbol: one that fails is absent from the map, never an error
 * for the rest. Keyed by provider symbol.
 */
export async function getCachedSeriesMany(read: SupabaseClient, priced: string[], since?: string): Promise<Map<string, DailySeries>> {
  const symbols = [...new Set(priced)];
  const out = new Map<string, DailySeries>();
  if (!symbols.length) return out;
  const rows = new Map<string, Row>();
  try {
    const { data } = await read.from("ticker_series").select("ticker,bars,fetched_at").in("ticker", symbols);
    for (const r of (data ?? []) as Row[]) rows.set(r.ticker, r);
  } catch (err) { swallowed("prices: cache read", err); }
  await mapPool(symbols, 6, async (s) => {
    try {
      const series = await resolveRow(s, rows.get(s) ?? null, since);
      if (series?.bars.length) out.set(s, series);
    } catch (err) { swallowed(`prices: ${s}`, err); }
  });
  return out;
}
