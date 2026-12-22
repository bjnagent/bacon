// Which of the day's movers a person could actually trade. Pure: lib/market does
// the fetching.
//
// The provider's raw top-gainers list was mostly debris: warrants, rights and
// units at $0.01 to $0.20 (GIXXR, YICCW, SBXE+), a bad print at +900%, and
// halted micro-caps. The desk was told these were "real gainers" and built ideas
// around them.

import { localDate } from "./marketClock";

export interface Mover {
  ticker: string;
  price: string;
  changePct: string; // e.g. "12.34%", as the provider gave it
  volume?: string;
  name?: string;
  /** The session the move belongs to. Absent when the provider didn't say. */
  asOf?: string;
  source?: string;
}

export interface MarketSignals {
  gainers: Mover[];
  losers: Mover[];
  mostActive: Mover[]; // attention flow
}

export const MIN_PRICE = 5;
/** Beyond this it is a bad print, a buyout or a reverse split, not a move to read into. */
export const MAX_MOVE_PCT = 60;
/** Shares, and dollars, that must have changed hands. A quiet name can jump 20% on one order. */
export const MIN_VOLUME = 200_000;
export const MIN_TURNOVER = 5_000_000;

/**
 * An ordinary share, going by how US exchanges spell the other kinds.
 *
 * Nasdaq adds a fifth letter: W warrant, R right, U unit, P/O/N/M preferred,
 * Z miscellaneous, Q bankrupt, V when-issued. NYSE and the data vendors use
 * marks instead: "+" or "-WT" warrant, "-UN" unit, "-P…" preferred, "=" unit.
 * One dash or dot and an A–C is a share class (BRK-B) and stays. A few real
 * five-letter shares end in one of those letters and are lost: a missing mover
 * costs less than a warrant presented as one.
 */
export function isOrdinaryShare(symbol: string): boolean {
  const s = symbol.trim().toUpperCase();
  if (/^[A-Z]{1,4}$/.test(s) || /^[A-Z]{1,4}[.-][A-C]$/.test(s)) return true;
  return /^[A-Z]{4}[A-Z]$/.test(s) && !/[WRUPONMZQV]$/.test(s);
}

const num = (v: unknown): number => {
  if (typeof v === "number") return v;
  // Yahoo wraps figures as { raw, fmt } unless asked not to.
  if (v && typeof v === "object" && "raw" in v) return num((v as { raw: unknown }).raw);
  if (typeof v !== "string") return NaN;
  const m = v.replace(/[,%$\s]/g, "");
  return m === "" ? NaN : Number(m);
};

/** Worth telling the desk about. Every figure must be present: a missing volume is not "enough volume". */
export function isTradeableMover(m: Mover): boolean {
  const price = num(m.price), move = num(m.changePct), volume = num(m.volume);
  return isOrdinaryShare(m.ticker)
    && price >= MIN_PRICE
    && Number.isFinite(move) && Math.abs(move) <= MAX_MOVE_PCT
    && volume >= MIN_VOLUME && volume * price >= MIN_TURNOVER;
}

/**
 * One Yahoo predefined screener (day_gainers, day_losers, most_actives).
 * An undocumented payload, so every field is checked and anything off is
 * dropped rather than guessed.
 */
export function parseYahooScreener(data: unknown): Mover[] {
  const quotes = (data as { finance?: { result?: { quotes?: unknown }[] } } | null)?.finance?.result?.[0]?.quotes;
  if (!Array.isArray(quotes)) return [];
  const out: Mover[] = [];
  for (const q of quotes as Record<string, unknown>[]) {
    if (!q || typeof q !== "object" || typeof q.symbol !== "string") continue;
    if (q.quoteType !== undefined && q.quoteType !== "EQUITY") continue;   // leveraged ETFs top every list
    const price = num(q.regularMarketPrice), pct = num(q.regularMarketChangePercent), volume = num(q.regularMarketVolume), at = num(q.regularMarketTime);
    if (![price, pct, volume].every(Number.isFinite)) continue;
    const name = [q.shortName, q.longName].find((n): n is string => typeof n === "string" && !!n.trim());
    out.push({
      ticker: q.symbol.toUpperCase(), price: price.toFixed(2), changePct: `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`, volume: String(Math.round(volume)), source: "Yahoo Finance",
      ...(name ? { name: name.trim().slice(0, 60) } : {}),
      ...(at > 1e9 ? { asOf: localDate(new Date(at * 1000), "America/New_York") } : {}),
    });
  }
  return out;
}

/** Alpha Vantage's TOP_GAINERS_LOSERS, one list of it. `last_updated` reads "2026-12-21 16:15:59 US/Eastern". */
export function parseAlphaMovers(rows: unknown, lastUpdated?: unknown): Mover[] {
  const asOf = typeof lastUpdated === "string" ? lastUpdated.match(/^\d{4}-\d{2}-\d{2}/)?.[0] : undefined;
  return (Array.isArray(rows) ? rows as Record<string, unknown>[] : [])
    .filter((g) => g && typeof g.ticker === "string")
    .map((g) => ({
      ticker: g.ticker as string, price: String(g.price ?? ""), changePct: String(g.change_percentage ?? ""), volume: String(g.volume ?? ""), source: "Alpha Vantage",
      ...(asOf ? { asOf } : {}),
    }));
}

const LIST_LIMIT = 5;

/** The three lists, filtered, with each name in only one of them. */
export function pickMovers(raw: MarketSignals, limit: number): MarketSignals {
  const seen = new Set<string>();
  const take = (list: Mover[], n: number) => list
    .filter((m) => isTradeableMover(m) && !seen.has(m.ticker))
    .slice(0, n)
    .map((m) => { seen.add(m.ticker); return m; });
  return { gainers: take(raw.gainers, limit), losers: take(raw.losers, Math.min(limit, LIST_LIMIT)), mostActive: take(raw.mostActive, Math.min(limit, LIST_LIMIT)) };
}
