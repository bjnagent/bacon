// Current prices (server-only).
//
// Two tiers, because they are genuinely different products:
//
//   Crypto    — REAL-TIME, from a public exchange endpoint. Keyless, no venue
//               agreement needed, because crypto venues publish their own book.
//   Equities  — DELAYED. Real-time equity data is a licensed product with a
//               market-data agreement behind it; Yahoo is delayed and its
//               terms do not cover redistribution. So an equity quote
//               here is the last daily close, and it says so.
//
// Every quote carries `live` and `source`. A number a person may act on has to
// declare how stale it is — a delayed close presented as a live price is the
// same class of error as a fabricated one, which the rest of this codebase
// already refuses to make.
//
// Nothing here is inferred: if a provider is unreachable or returns something
// unparseable, the quote is null. It is never estimated, and never carried
// forward from a previous value as though it were current.

import { getDailySeries, type DailySeries } from "./market";
import { resolveInstrument } from "./instruments";
import { swallowed } from "./log";

const UA = "Mozilla/5.0 (compatible; BaconResearch/1.0)";
const FETCH_TIMEOUT_MS = 5000;

export interface Quote {
  symbol: string;
  price: number;
  /** 24h for crypto, close-over-close for equities. Null when unavailable. */
  changePct: number | null;
  /** When the price is FROM, not when we fetched it. */
  at: string;
  /** false = delayed. Callers must surface this rather than imply real-time. */
  live: boolean;
  source: string;
}

/** Crypto pairs are the `BASE-QUOTE` form the ticker parser already preserves. */
export function isCryptoPair(ticker: string): boolean {
  return /^[A-Z]{2,6}-(USD|USDT|USDC|EUR|GBP)$/.test(ticker.toUpperCase());
}

/** How closes are obtained. Routes pass the shared price cache, so a quote and a chart show the same close. */
export type CloseLoader = (priced: string) => Promise<DailySeries | null>;

const finite = (v: unknown): number | null => {
  const n = typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

// Real-time crypto is short-lived by definition; a minute-old "live" price is a
// lie. Equities ride the existing daily-series cache instead.
const CRYPTO_TTL_MS = 20_000;
/** A pair Coinbase doesn't list (null) isn't asked about again for this long. */
const UNLISTED_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_CACHED = 2000;
const cryptoCache = new Map<string, { at: number; q: Quote | null }>();

/** The body, or null when there is no such pair. A refusal or an outage throws. */
async function coinbaseJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url, { cache: "no-store", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`Coinbase request failed (${res.status})`);
  return await res.json() as T;
}

/**
 * Coinbase's public product stats: open/high/low/volume/last for the rolling 24h.
 * One call yields both the current price and the change, which is why it is
 * preferred over the simpler spot endpoint.
 *
 * NOT verified against the live API from this environment — outbound requests
 * are blocked here by policy. Every field is therefore validated rather than
 * trusted, and an unexpected shape degrades to null instead of a wrong number.
 */
async function fetchCoinbase(pair: string): Promise<Quote | null> {
  const d = await coinbaseJson<Record<string, unknown>>(`https://api.exchange.coinbase.com/products/${encodeURIComponent(pair)}/stats`);
  const price = finite(d?.last);
  const open = finite(d?.open);
  if (!price) return null;
  return {
    symbol: pair,
    price,
    changePct: open ? ((price - open) / open) * 100 : null,
    at: new Date().toISOString(),
    live: true,
    source: "Coinbase",
  };
}

/** Price-only fallback if the stats shape is not what we expect. */
async function fetchCoinbaseSpot(pair: string): Promise<Quote | null> {
  const d = await coinbaseJson<{ data?: { amount?: unknown } }>(`https://api.coinbase.com/v2/prices/${encodeURIComponent(pair)}/spot`);
  const price = finite(d?.data?.amount);
  if (!price) return null;
  return { symbol: pair, price, changePct: null, at: new Date().toISOString(), live: true, source: "Coinbase" };
}

/**
 * Last daily close. Explicitly `live: false` — this is what an equity quote is
 * without a market-data licence, and the UI is expected to say so.
 */
async function delayedClose(ticker: string, load: CloseLoader): Promise<Quote | null> {
  const series = await load(ticker);
  const bars = series?.bars ?? [];
  if (!bars.length) return null;
  const [latest, prior] = bars;                     // newest-first
  const price = finite(latest.close);
  if (!price) return null;
  const prev = prior ? finite(prior.close) : null;
  return {
    symbol: ticker,
    price,
    changePct: prev ? ((price - prev) / prev) * 100 : null,
    at: latest.date,
    live: false,
    source: "daily close",
  };
}

/** One current price, or null. Never a guess, never a stale value passed off as current. */
export async function getQuote(rawTicker: string, load: CloseLoader = getDailySeries): Promise<Quote | null> {
  const ins = resolveInstrument(rawTicker);
  if (!ins) return null;
  const ticker = ins.priced;

  if (ins.kind === "crypto") {
    const hit = cryptoCache.get(ticker);
    if (hit && Date.now() - hit.at < (hit.q ? CRYPTO_TTL_MS : UNLISTED_TTL_MS)) return hit.q;
    let failed = false;
    for (const src of [fetchCoinbase, fetchCoinbaseSpot]) {
      try {
        const q = await src(ticker);
        if (q) { cryptoCache.set(ticker, { at: Date.now(), q }); return q; }
      } catch (err) { failed = true; swallowed(`quote: ${ticker} via ${src.name}`, err); }
    }
    if (cryptoCache.size >= MAX_CACHED) cryptoCache.clear();
    if (!failed) cryptoCache.set(ticker, { at: Date.now(), q: null });
    return null;
  }

  try { return await delayedClose(ticker, load); }
  catch (err) { swallowed(`quote: ${ticker} delayed close`, err); return null; }
}

/**
 * Batch, keyed by what was asked for (upper-cased): "USD/JPY" answers under
 * "USD/JPY", with the priced symbol inside. Independent per symbol, so one dead
 * provider cannot empty the board.
 */
export async function getQuotes(tickers: string[], load: CloseLoader = getDailySeries): Promise<Record<string, Quote>> {
  const unique = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  const settled = await Promise.all(unique.map(async (t) => [t, await getQuote(t, load)] as const));
  const out: Record<string, Quote> = {};
  for (const [t, q] of settled) if (q) out[t] = q;
  return out;
}
