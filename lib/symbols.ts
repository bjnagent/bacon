// Turning what a person typed into a symbol that actually exists.
//
// `cleanTicker` (lib/market.ts) is a syntactic EXTRACTOR: it pulls a
// ticker-shaped token out of prose. It is deliberately not changed here,
// because every price path in the app is built on it and it is the function
// that once truncated 7203.T to "T".
//
// But extraction alone cannot tell a symbol from a word. Typing "Nike" produced
// "NIKE" — symbol-shaped, and listed nowhere. Both the price fetch and the SEC
// fetch returned null, both context blocks silently dropped out of the prompt,
// and the model answered the FUNDAMENTAL, VALUATION, TECHNICAL and HEALTH
// lenses from memory: FY2025 results and a 2025 share price, stated as current.
//
// So this module adds the step extraction cannot do — it checks candidates
// against the real universe of listed symbols, and falls back to a company-name
// lookup. The guarantee it makes is that it is never WORSE than the old
// behaviour: if the SEC index is unreachable, or the asset is not US-listed
// (0700.HK, BTC-USD, EURUSD=X), the answer is exactly what `cleanTicker`
// returns today — flagged unverified, so the caller can say so rather than let
// the model quietly invent the missing numbers.

import { resolveInstrument } from "./instruments";
import { cleanTicker } from "./market";
import { isKnownTicker, tickerForName } from "./fundamentals";
import { sameName, searchListings } from "./worldListings";

export interface Resolution {
  symbol: string | null;
  /**
   * symbol — the input named a symbol the SEC lists.
   * name   — matched a company name ("Nike" -> NKE).
   * guess  — `cleanTicker`'s extraction, NOT confirmed against any listing.
   * unresolved — nothing usable at all.
   */
  how: "symbol" | "name" | "guess" | "unresolved";
  verified: boolean;
}

// A bare symbol, whole-string. Same suffix vocabulary as cleanTicker.
const BARE = /^(\^[A-Z0-9]{1,10}|[A-Z0-9]{1,10}(\.[A-Z]{1,3}|-[A-Z]{1,5}|=[XF])?)$/;

// Ticker-SHAPED words that sit next to real tickers and are not tickers. This
// is why the parenthesis rule cannot be folded into cleanTicker: bacon already
// stores "TYOYY (ADR) / 6976.T (Tokyo)", and a naive "prefer the parenthesis"
// rule resolves that to ADR.
const NOT_SYMBOLS = new Set(["ADR", "ADS", "ORD", "OTC", "NYSE", "NASDAQ", "AMEX", "LSE", "TSX", "ASX", "SEHK", "CLASS", "A", "B", "C", "US", "USD", "INC", "CORP", "LTD", "PLC", "CO"]);

/** Symbol candidates, best first. Deliberately ordered so today's behaviour is tried first. */
export function candidates(raw: string): string[] {
  const s = String(raw).toUpperCase();
  const out: string[] = [];
  const push = (v?: string | null) => {
    const t = (v ?? "").trim();
    if (t && BARE.test(t) && !NOT_SYMBOLS.has(t)) out.push(t);
  };
  push(cleanTicker(raw));
  // "(NKE)" and "(NASDAQ: NKE)" — the ticker a person helpfully supplies is
  // ignored by extraction, which takes the company name in front of it instead.
  for (const m of s.matchAll(/\(([^)]*)\)/g)) push(m[1].replace(/^[A-Z .]+:\s*/, ""));
  push(s);
  return [...new Set(out)];
}

/** What resolution degrades to: the old behaviour, honestly labelled. */
export function unverified(raw: string): Resolution {
  // A pair, a future or a coin is known from lib/instruments: extraction alone
  // reads "USD/JPY" as USD, a leveraged chip fund.
  const ins = resolveInstrument(raw);
  const guess = ins && ins.kind !== "equity" && ins.kind !== "etf" ? ins.priced : cleanTicker(raw);
  return guess ? { symbol: guess, how: "guess", verified: false } : { symbol: null, how: "unresolved", verified: false };
}

/**
 * Resolve a typed asset to a listed symbol.
 *
 * Never throws and never blocks on the network for longer than the caller's
 * signal allows — an unreachable SEC index degrades to `unverified`, which is
 * precisely the behaviour that shipped before this module existed.
 */
export async function resolveSymbol(raw: string, signal?: AbortSignal): Promise<Resolution> {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return { symbol: null, how: "unresolved", verified: false };
  const bySymbol = async (): Promise<Resolution | null> => {
    for (const c of candidates(trimmed)) {
      if (await isKnownTicker(c, signal)) return { symbol: c, how: "symbol", verified: true };
    }
    return null;
  };
  const byName = async (): Promise<Resolution | null> => {
    const listed = await tickerForName(trimmed, signal);
    if (listed) return { symbol: listed, how: "name", verified: true };
    // Listed, but not in the US: "China Mobile" is 0941.HK. A symbol that already
    // names its exchange needs no search.
    if (!/[a-z]{2}|\s/i.test(trimmed) || /[.=^]/.test(trimmed)) return null;
    const abroad = sameName(await searchListings(trimmed, signal) ?? [], trimmed);
    return abroad && { symbol: abroad.symbol, how: "name", verified: true };
  };
  try {
    // Several words are a name first. OPEN, AIR and S are all tickers, and none
    // of them is Open Text, Air Products or the S&P 500.
    const words = /\s/.test(trimmed);
    const ins = words ? resolveInstrument(trimmed) : null;
    if (ins && ins.kind !== "equity" && ins.kind !== "etf") return unverified(trimmed);
    const found = words ? await byName() ?? await bySymbol() : await bySymbol() ?? await byName();
    if (found) return found;
  } catch { /* index unreachable — fall through to the syntactic guess */ }
  return unverified(trimmed);
}
