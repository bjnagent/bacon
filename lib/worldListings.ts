// Companies and funds listed anywhere, by name or symbol, from Yahoo's keyless
// search (server-only). The SEC's register (lib/fundamentals) is asked first and
// knows only what files in the US.

import { companyName, type Company } from "./companies";
import { nameKey } from "./fundamentals";
import { swallowed } from "./log";

const UA = "Mozilla/5.0 (compatible; BaconResearch/1.0)";
const TIMEOUT_MS = 4000;
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED = 2000;
const cache = new Map<string, { at: number; found: Company[] }>();

interface YahooQuote { symbol?: unknown; shortname?: unknown; longname?: unknown; quoteType?: unknown }

/** Yahoo's answer as companies and funds, in its own order (which is by how much each trades). */
export function parseSearch(data: unknown): Company[] {
  const quotes = (data as { quotes?: unknown } | null)?.quotes;
  const out: Company[] = [];
  for (const q of (Array.isArray(quotes) ? quotes : []) as YahooQuote[]) {
    const symbol = typeof q?.symbol === "string" ? q.symbol.toUpperCase() : "";
    const name = typeof q?.longname === "string" && q.longname ? q.longname : typeof q?.shortname === "string" ? q.shortname : "";
    if (!symbol || !name || (q.quoteType !== "EQUITY" && q.quoteType !== "ETF")) continue;
    out.push({ symbol, name: companyName(name, symbol) });
  }
  return out;
}

/**
 * Listed companies and funds anywhere, by name or symbol. Null when the service
 * didn't answer, which is not the same as nothing matching.
 */
export async function searchListings(query: string, signal?: AbortSignal): Promise<Company[] | null> {
  const q = query.trim().slice(0, 60);
  if (!q) return [];
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.found;
  try {
    const limit = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetch(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0&listsCount=0`, {
      cache: "no-store", headers: { "User-Agent": UA }, signal: signal ? AbortSignal.any([signal, limit]) : limit,
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const found = parseSearch(await res.json());
    if (cache.size >= MAX_CACHED) cache.clear();
    cache.set(key, { at: Date.now(), found });
    return found;
  } catch (e) {
    swallowed("listing search", e);
    return null;
  }
}

/** The result whose name is what was typed, or starts with it as whole words. A looser match would guess. */
export function sameName(found: Company[], typed: string): Company | null {
  const want = nameKey(typed);
  if (want.length < 2) return null;
  const keyed = found.map((c) => ({ c, k: nameKey(c.name) }));
  return (keyed.find(({ k }) => k === want) ?? keyed.find(({ k }) => k.startsWith(`${want} `)))?.c ?? null;
}
