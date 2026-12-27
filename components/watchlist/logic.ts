// Pure helpers for the Watchlist tab: no React, no I/O, unit-tested.

import { shortName, tickerTag } from "@/lib/displayName";
import { needsClass, pricedSymbol } from "@/lib/instruments";
import type { MarketClock, PriceSeries } from "@/lib/marketTypes";
import { METER_LABEL, type Meter } from "@/lib/plans";
import type { WatchRow } from "@/lib/types";

/** A shell watchlist item plus whatever detail columns the row carries. */
export type NameRow = { id: string; symbol: string; asset_class: string; name?: string | null } & Partial<Omit<WatchRow, "id" | "symbol" | "asset_class">>;

/** A name added on this device and not yet confirmed by the server. */
export const isPending = (r: { id: string }) => r.id.startsWith("tmp-");

// ---- Bacon's read -----------------------------------------------------------

/** The stance as a plain word, or null when the name hasn't been read yet (never a guess). */
export function leanWord(lean: string | null | undefined): string | null {
  switch (lean) {
    case "constructive": return "Positive";
    case "mixed": return "Mixed";
    case "cautious": return "Cautious";
    case "limited-data": return "Limited data";
    default: return null;
  }
}

export const CONVICTION_LABELS = ["Not set", "Watching", "Tentative", "Building", "Strong", "High"];

/** How many names one night's run covers (app/api/cron/sweep takes the six checked longest ago). */
export const NIGHTLY_CHECKS = 6;

/**
 * What happens to these names overnight, said truthfully: only plans with a
 * personal brief get a nightly run, it can be switched off, and it covers six
 * names a night. Null while we don't know.
 */
export function nightlyLine(count: number, included: boolean, on: boolean | null): string | null {
  if (!included) return "On the free plan, names are checked when you ask.";
  if (on == null) return null;
  if (!on) return "Your nightly run is off, so names are checked only when you ask.";
  if (count <= NIGHTLY_CHECKS) return `Bacon checks the news on ${count === 1 ? "it" : "them"} every night.`;
  return "Bacon checks the news on six names a night, starting with the one checked longest ago.";
}

// ---- asset classes ----------------------------------------------------------

/** The stored asset-class strings (lib/lenses ASSET_CLASSES) with short labels. */
export const CLASS_OPTIONS: { value: string; label: string; many: string }[] = [
  { value: "Equity / Stock", label: "Stock", many: "Stocks" },
  { value: "ETF / Fund", label: "ETF", many: "ETFs" },
  { value: "Crypto", label: "Crypto", many: "Crypto" },
  { value: "FX / Currency pair", label: "Currency", many: "Currencies" },
  { value: "Commodity", label: "Commodity", many: "Commodities" },
  { value: "Bond / Rates", label: "Bond", many: "Bonds" },
];

export function classShort(cls: string | null | undefined): string {
  return CLASS_OPTIONS.find((o) => o.value === cls)?.label ?? (cls || "Stock");
}

const CRYPTO = new Set(["BTC", "ETH", "SOL", "XRP", "ADA", "DOGE", "AVAX", "DOT", "LINK", "LTC", "BCH", "MATIC", "ATOM", "UNI", "XLM", "SHIB", "TRX", "TON", "NEAR", "APT", "ARB", "OP", "SUI"]);
const ETFS = new Set(["SPY", "QQQ", "IWM", "DIA", "VTI", "VOO", "VT", "VEA", "VWO", "EEM", "EFA", "TLT", "IEF", "SHY", "HYG", "LQD", "GLD", "SLV", "USO", "UNG", "SMH", "SOXX", "XLE", "XLF", "XLK", "XLV", "XLI", "XLU", "ARKK", "IBIT", "URA", "GDX", "KWEB", "FXI", "EWJ", "EWS", "EWA"]);
const COMMODITIES = new Set(["GOLD", "SILVER", "OIL", "WTI", "BRENT", "COPPER", "NATGAS", "URANIUM", "HG", "GC", "SI", "CL", "NG", "XAU", "XAG", "WHEAT", "CORN"]);
const FIAT = new Set(["USD", "EUR", "JPY", "GBP", "AUD", "NZD", "CAD", "CHF", "SGD", "HKD", "CNY", "CNH", "SEK", "NOK", "MXN", "INR", "KRW", "ZAR", "BRL", "TRY"]);

/**
 * Best guess at the asset class from what was typed, so the common case needs
 * no extra tap. The member can always override it before tracking.
 */
export function guessClass(raw: string): string {
  const s = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!s) return "Equity / Stock";
  const pair = s.match(/^([A-Z]{2,6})[/-]([A-Z]{3,4})$/);
  if (pair) {
    if (CRYPTO.has(pair[1])) return "Crypto";
    if (FIAT.has(pair[1]) && FIAT.has(pair[2])) return "FX / Currency pair";
  }
  if (CRYPTO.has(s)) return "Crypto";
  if (ETFS.has(s)) return "ETF / Fund";
  if (COMMODITIES.has(s)) return "Commodity";
  if (/^(US)?(2|5|10|30)Y$/.test(s)) return "Bond / Rates";
  return "Equity / Stock";
}

/** One-tap starters for an empty watchlist. Symbols only, no figures. */
export const POPULAR: { symbol: string; cls: string; name: string }[] = [
  { symbol: "NVDA", cls: "Equity / Stock", name: "Nvidia" },
  { symbol: "AAPL", cls: "Equity / Stock", name: "Apple" },
  { symbol: "MSFT", cls: "Equity / Stock", name: "Microsoft" },
  { symbol: "TSLA", cls: "Equity / Stock", name: "Tesla" },
  { symbol: "BTC", cls: "Crypto", name: "Bitcoin" },
  { symbol: "GLD", cls: "ETF / Fund", name: "Gold" },
  { symbol: "SPY", cls: "ETF / Fund", name: "S&P 500" },
  { symbol: "AMZN", cls: "Equity / Stock", name: "Amazon" },
];

/** The class filter earns its row only on a long, genuinely mixed list. */
export const FILTER_FROM = 8;
export function classFilters(rows: Pick<NameRow, "asset_class">[]): { value: string; label: string; count: number }[] {
  if (rows.length < FILTER_FROM) return [];
  const found = CLASS_OPTIONS
    .map((o) => ({ value: o.value, label: o.many, count: rows.filter((r) => r.asset_class === o.value).length }))
    .filter((o) => o.count > 0);
  return found.length > 1 ? found : [];
}

// ---- prices -----------------------------------------------------------------

/**
 * The symbol to ask for a price by. A few letters are two things ("HG" is
 * copper or Hamilton Insurance, "CL" crude or Colgate), and the price route
 * only knows which when the name is already on the watchlist. Here the class is
 * in hand, so say exactly which one is meant.
 */
export function priceKey(symbol: string, cls: string | null | undefined): string {
  return (needsClass(symbol) && pricedSymbol(symbol, null, cls)) || symbol;
}

/** One key per instrument, whatever it was called: HG as a commodity, HG=F and Copper are all the same thing. */
export function sameThing(symbol: string | null | undefined, cls?: string | null): string {
  return (pricedSymbol(symbol, null, cls) ?? symbol ?? "").trim().toUpperCase();
}

/** The last session's move. A yield moves in points: 4.20% to 4.25% is +0.05, not +1.2%. */
export function lastMove(series: Pick<PriceSeries, "kind" | "change" | "changePct">): { value: number | null; unit: "%" | "pt" } {
  return series.kind === "rate" ? { value: series.change, unit: "pt" } : { value: series.changePct, unit: "%" };
}

/** What to call a followed name on screen: Nike for NKE when we know it, Copper for "HG=F". The symbol stays the key for everything else. */
export function nameOf(r: { symbol: string; asset_class?: string | null; name?: string | null }): string {
  return r.name?.trim() || shortName(r.symbol, r.asset_class);
}

/**
 * The quiet label beside it: the symbol when the title is a name (Bitcoin, BTC),
 * the company when the price source gives one, else what kind of thing it is.
 * A plain stock with nothing to add gets nothing.
 */
export function secondLabel(symbol: string, cls: string | null | undefined, series: Pick<PriceSeries, "label"> | null, name?: string | null): string | null {
  const title = nameOf({ symbol, asset_class: cls, name });
  const tag = tickerTag(symbol, title);
  if (tag) return tag;
  const flat = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const label = series?.label.trim() ?? "";
  if (label && flat(label) !== flat(symbol) && flat(label) !== flat(title)) return label;
  return !cls || cls === "Equity / Stock" ? null : classShort(cls);
}

// ---- the header line ----------------------------------------------------------

/** "Friday's close" mid-sentence: only Today and Yesterday lose their capital. */
export function closePhrase(clock: Pick<MarketClock, "closeLabel">): string {
  return clock.closeLabel.replace(/^(Today|Yesterday)/, (w) => w.toLowerCase());
}

/**
 * "8 names. Prices: Friday's close. News checked 6h ago." Each part only when it
 * is known, and no date is claimed for prices that didn't arrive.
 */
export function headerLine(p: { loaded: boolean; failed: boolean; count: number; clock: Pick<MarketClock, "closeLabel"> | null; checked: string | null; noPrices?: boolean }): string {
  if (!p.loaded) return "Loading your names";
  if (!p.count) return p.failed ? "The names you follow" : "Follow a company and it shows up here";
  return [
    `${plural(p.count, "name")}.`,
    p.noPrices ? "No prices right now." : p.clock && `Prices: ${closePhrase(p.clock)}.`,
    p.checked && `News checked ${p.checked}.`,
  ].filter(Boolean).join(" ");
}

/** When any of these names was last checked, newest first; null when none has been. */
export function newestCheck(rows: Pick<NameRow, "last_scan_at">[]): string | null {
  return rows.reduce<string | null>((m, r) => (r.last_scan_at && (!m || r.last_scan_at > m) ? r.last_scan_at : m), null);
}

// ---- sorting ------------------------------------------------------------------

export type SortKey = "move" | "name" | "newest";
export const SORTS: { value: SortKey; label: string }[] = [
  { value: "move", label: "Biggest move" },
  { value: "name", label: "A to Z" },
  { value: "newest", label: "Newest" },
];

const byName = (a: NameRow, b: NameRow) => nameOf(a).localeCompare(nameOf(b), "en", { numeric: true, sensitivity: "base" });

/**
 * A new array in the chosen order. "Biggest move" ranks by size in either
 * direction and puts names without a price last; ties fall back to A to Z so
 * the order never depends on how the list happened to arrive.
 */
export function sortRows(rows: NameRow[], sort: SortKey, movePct: (r: NameRow) => number | null | undefined): NameRow[] {
  const out = [...rows];
  if (sort === "name") return out.sort(byName);
  if (sort === "newest") {
    // An unconfirmed add has no date yet: it is the newest thing here.
    const at = (r: NameRow) => (isPending(r) ? "9999" : r.created_at ?? "");
    return out.sort((a, b) => at(b).localeCompare(at(a)) || byName(a, b));
  }
  const size = new Map(out.map((r) => {
    const m = movePct(r);
    return [r.id, m == null || !Number.isFinite(m) ? -1 : Math.abs(m)] as const;
  }));
  return out.sort((a, b) => size.get(b.id)! - size.get(a.id)! || byName(a, b));
}

const SORT_KEY = "bacon.watchlist.sort";

/** The order chosen on this device. Anything unreadable is the default. */
export function readSort(): SortKey {
  try {
    const v = window.localStorage.getItem(SORT_KEY);
    return SORTS.find((o) => o.value === v)?.value ?? "move";
  } catch { return "move"; }
}

export function writeSort(v: SortKey): void {
  try { window.localStorage.setItem(SORT_KEY, v); } catch { /* private mode or storage full: it just won't be remembered */ }
}

// ---- checking the news on every name ----------------------------------------------

/**
 * What "Check the news" would do right now. The button stays short; the sheet it
 * opens says what it will use. Each name costs one refresh
 * (/api/track-update consumes one "update" per call), so with fewer left than
 * names it covers the ones checked longest ago. `left` is null when unmetered.
 */
export function checkAllPlan(rows: NameRow[], left: number | null): { targets: NameRow[]; label: string } {
  const real = rows.filter((r) => !isPending(r));
  const targets = [...real]
    .sort((a, b) => (a.last_scan_at ?? "").localeCompare(b.last_scan_at ?? ""))
    .slice(0, left == null ? real.length : Math.max(0, left));
  const n = targets.length, all = n === real.length;
  return { targets, label: all || !n ? "Check the news" : `Check the news on ${n} of ${real.length}` };
}

/** "Uses 1 refresh. 9 left this month." for anything that costs exactly one. */
export function oneRefreshHint(left: number | null, meter: Meter = "update"): string {
  const { one, many } = METER_LABEL[meter];
  if (left == null) return `Uses 1 ${one}.`;
  if (left === 0) return `No ${many} left this month.`;
  return `Uses 1 ${one}. ${left} left this month.`;
}

// ---- nightly picks ------------------------------------------------------------------

/** "+8.2%" / "8.2" / "▲ 8.2 %" → 8.2. Null when there is no number to show. */
export function parseMovePct(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = String(raw).replace(/,/g, "").match(/([+\-−]?)\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[2]);
  if (!Number.isFinite(n)) return null;
  return m[1] === "-" || m[1] === "−" || /▼/.test(raw) ? -n : n;
}

/** The symbol to track or open for a pick: its ticker, or its name when none. */
export function pickSymbol(ticker: string | null | undefined, name: string): string {
  const t = (ticker || "").trim();
  return t && t !== "—" ? t : name.trim();
}

// ---- small things ---------------------------------------------------------------------

/** Data older than this is refreshed quietly when the tab comes back on screen. */
export const STALE_MS = 5 * 60_000;

export function isStale(lastAt: number, now: number, ms = STALE_MS): boolean {
  return lastAt > 0 && now - lastAt > ms;
}

/** "5 names" / "1 name". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "2026-10-09" → "Oct 9, 2026", without time zone drift. */
export function formatDay(ymd: string): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
