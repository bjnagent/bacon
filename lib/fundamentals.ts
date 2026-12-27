// Real company fundamentals from SEC EDGAR XBRL (free, official, keyless) — the
// same primary-source ethos as lib/insider.ts and lib/macro.ts. This is the
// accuracy foundation: the FUNDAMENTAL and VALUATION lenses are the most
// number-heavy, and web-search alone is the highest hallucination surface for
// exactly those numbers. Here we hand the model the ACTUAL FILED figures
// (revenue, margins, EPS, shares) so it reasons over ground truth, and derive a
// real market cap / P/E / PEG from those + the live price — never invented.
//
// US filers only (EDGAR is US). A non-US ticker, an unmatched symbol, or any
// fetch failure returns null, and the lens degrades to web-search exactly as
// before — so this only ever ADDS accuracy, never breaks a read.

import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "./supabase/admin";
import { companyName, type Company } from "./companies";
import { orNull, swallowed } from "./log";
import type { Split } from "./market";

export const FUNDAMENTALS_SOURCE = "SEC EDGAR (XBRL company facts)";

const SEC_HEADERS = {
  // SEC fair-use asks requesters to identify themselves (same as lib/insider.ts).
  "User-Agent": `bacon-research-app/1.0 (${process.env.SEC_CONTACT_EMAIL || "contact@bacon.app"})`,
};

// ---------- XBRL shapes ----------

// One observation in a companyconcept response. Duration concepts (revenue) carry
// `start`+`end`; instant concepts (assets, shares) carry only `end`.
export interface XbrlPoint {
  start?: string;
  end: string;
  val: number;
  fy?: number;
  fp?: string;   // FY | Q1 | Q2 | Q3
  form?: string; // 10-K | 10-Q | ...
  filed?: string;
}

export interface Fundamentals {
  ticker: string;
  cik: string;
  fiscalYear: number | null;      // the FY every flow figure below is from
  asOf: string | null;            // latest balance-sheet date
  revenue: number | null;
  revenuePrior: number | null;
  revenueGrowthPct: number | null;
  netIncome: number | null;
  netIncomePrior: number | null;
  earningsGrowthPct: number | null;
  grossMarginPct: number | null;
  operatingMarginPct: number | null;
  netMarginPct: number | null;
  epsDiluted: number | null;      // latest FY diluted EPS
  epsFiled?: string | null;       // when that EPS was filed; a later split isn't in it
  sharesOutstanding: number | null;
  sharesAsOf?: string | null;
  assets: number | null;
  liabilities: number | null;
  equity: number | null;
  debtToEquity: number | null;
}

export interface Valuation {
  price: number;
  marketCap: number | null;
  peTrailing: number | null;
  pegRatio: number | null;        // P/E ÷ growth% (earnings growth, revenue fallback)
  pegBasis: "earnings" | "revenue" | null;
  /** A split since the EPS / the share count was filed: the ratios built on it are left out. */
  epsSplit: Split | null;
  sharesSplit: Split | null;
}

// ---------- pure helpers (unit-tested) ----------

const DAY = 86_400_000;
const yearApart = (from: string, to: string): boolean => {
  const days = (new Date(to).getTime() - new Date(from).getTime()) / DAY;
  return days >= 330 && days <= 400;
};
const isFullYear = (p: XbrlPoint): boolean => !!p.start && yearApart(p.start, p.end);

interface Annual { fy: number; end: string; val: number; filed?: string }

// Latest two distinct fiscal years of an ANNUAL flow concept (revenue, net
// income, EPS…), newest first. Restricts to full-year windows from annual
// filings so a quarter is never mistaken for a year; dedupes by fiscal year.
export function annualSeries(points: XbrlPoint[] | undefined): Annual[] {
  if (!Array.isArray(points)) return [];
  const byFy = new Map<string, Annual & { i: number }>();
  points.forEach((p, i) => {
    if (!(Number.isFinite(p.val) && isFullYear(p) && (p.fp === "FY" || (p.form || "").startsWith("10-K")))) return;
    const key = p.fy != null ? String(p.fy) : p.end.slice(0, 4);
    const prev = byFy.get(key);
    // Per fiscal year keep the latest period-end; on an identical end (a
    // restatement/amendment) keep the one filed later — i.e. later in the array.
    if (!prev || p.end > prev.end || (p.end === prev.end && i > prev.i)) {
      byFy.set(key, { fy: p.fy ?? Number(p.end.slice(0, 4)), end: p.end, val: p.val, filed: p.filed, i });
    }
  });
  return [...byFy.values()]
    .map(({ fy, end, val, filed }) => ({ fy, end, val, filed }))
    .sort((a, b) => (a.end < b.end ? 1 : -1));
}

// Latest point-in-time value of an INSTANT concept (assets, equity…).
export function latestInstant(points: XbrlPoint[] | undefined): { end: string; val: number } | null {
  if (!Array.isArray(points)) return null;
  const instants = points
    .filter((p) => Number.isFinite(p.val) && !p.start)
    .sort((a, b) => (a.end < b.end ? 1 : -1));
  return instants.length ? { end: instants[0].end, val: instants[0].val } : null;
}

// SUM of an instant concept across all rows sharing the latest `end`. Needed for
// dei:EntityCommonStockSharesOutstanding: a dual/multi-class filer (GOOGL, BRK)
// reports one share count PER CLASS at the same date, so taking a single instant
// undercounts total shares and halves market cap. We sum the classes at the
// latest date. (Restatements of the SAME class at the same end are rare on the
// cover-page count; the risk of a modest over-count is preferable to the ~2x
// under-count of dropping a class, and the value is labelled an estimate.)
export function sumLatestInstant(points: XbrlPoint[] | undefined): { end: string; val: number } | null {
  if (!Array.isArray(points)) return null;
  const instants = points.filter((p) => Number.isFinite(p.val) && !p.start);
  if (!instants.length) return null;
  const latestEnd = instants.reduce((m, p) => (p.end > m ? p.end : m), instants[0].end);
  const val = instants.filter((p) => p.end === latestEnd).reduce((s, p) => s + p.val, 0);
  return val > 0 ? { end: latestEnd, val } : null;
}

// Growth is only meaningful off a POSITIVE base. A prior-year loss (prior<=0)
// makes YoY% undefined, not a huge positive — the old Math.abs(prior) turned a
// loss→profit swing into fake triple-digit growth and, via PEG, a deceptively
// "undervalued" ratio fed to the model as ground truth. Return null instead so
// PEG falls back to revenue growth or is omitted.
const growthPct = (latest: number | null, prior: number | null): number | null =>
  latest != null && prior != null && prior > 0 ? ((latest - prior) / prior) * 100 : null;

const marginPct = (part: number | null, whole: number | null): number | null =>
  part != null && whole != null && whole !== 0 ? (part / whole) * 100 : null;

// Derive the price-dependent valuation from filed fundamentals + a live close.
// Pure so it's unit-tested; the route supplies the price it already fetched.
//
// Prices are restated for a split the day it happens; filings only from the next
// one. In between, price ÷ EPS is off by the whole split, so it isn't worked out.
export function deriveValuation(f: Fundamentals, price: number, splits: Split[] = []): Valuation | null {
  if (!(price > 0)) return null;
  const splitSince = (date: string | null | undefined) => splits.find((s) => !date || s.date > date) ?? null;
  const epsSplit = f.epsDiluted != null ? splitSince(f.epsFiled) : null;
  const sharesSplit = f.sharesOutstanding != null ? splitSince(f.sharesAsOf) : null;
  const marketCap = !sharesSplit && f.sharesOutstanding && f.sharesOutstanding > 0 ? price * f.sharesOutstanding : null;
  const peTrailing = !epsSplit && f.epsDiluted && f.epsDiluted > 0 ? price / f.epsDiluted : null;
  // PEG needs a positive growth rate; prefer earnings growth, fall back to revenue.
  let pegBasis: Valuation["pegBasis"] = null;
  let growth: number | null = null;
  if (f.earningsGrowthPct != null && f.earningsGrowthPct > 0) { growth = f.earningsGrowthPct; pegBasis = "earnings"; }
  else if (f.revenueGrowthPct != null && f.revenueGrowthPct > 0) { growth = f.revenueGrowthPct; pegBasis = "revenue"; }
  const pegRatio = peTrailing != null && growth != null && growth > 0 ? peTrailing / growth : null;
  return { price, marketCap, peTrailing, pegRatio, pegBasis: pegRatio != null ? pegBasis : null, epsSplit, sharesSplit };
}

// Assemble a Fundamentals object from the raw concept point-arrays. Kept pure and
// separate from fetching so it's fully unit-testable with fixture JSON.
export function assembleFundamentals(
  ticker: string,
  cik: string,
  concepts: {
    revenue?: XbrlPoint[]; netIncome?: XbrlPoint[]; grossProfit?: XbrlPoint[]; operatingIncome?: XbrlPoint[];
    eps?: XbrlPoint[]; shares?: XbrlPoint[]; assets?: XbrlPoint[]; liabilities?: XbrlPoint[]; equity?: XbrlPoint[];
  }
): Fundamentals | null {
  const rev = annualSeries(concepts.revenue);
  const ni = annualSeries(concepts.netIncome);
  const gp = annualSeries(concepts.grossProfit);
  const oi = annualSeries(concepts.operatingIncome);
  const eps = annualSeries(concepts.eps);
  const counted = sumLatestInstant(concepts.shares); // sum share classes (dual-class fix)
  const assets = latestInstant(concepts.assets);
  const liabilities = latestInstant(concepts.liabilities);
  const equity = latestInstant(concepts.equity);

  // Need at least one hard flow figure to be worth grounding; else let search handle it.
  const newest = [rev, ni, eps].flatMap((s) => s.slice(0, 1)).sort((a, b) => (a.end < b.end ? 1 : -1))[0];
  if (!newest) return null;

  // One year for every figure. A company can stop reporting a line, and its last
  // value from years ago must not be set against this year's profit.
  const latest = (s: Annual[]) => s.find((p) => p.end === newest.end) ?? null;
  const prior = (s: Annual[]) => (latest(s) && s.find((p) => yearApart(p.end, newest.end))?.val) ?? null;
  const revenue = latest(rev)?.val ?? null, revenuePrior = prior(rev);
  const netIncome = latest(ni)?.val ?? null, netIncomePrior = prior(ni);
  // A 10-K's cover counts the shares after its year-end, so an older count is from another time.
  const shares = counted && counted.end >= newest.end ? counted : null;

  return {
    ticker, cik,
    fiscalYear: newest.fy,
    asOf: assets?.end ?? shares?.end ?? null,
    revenue, revenuePrior,
    revenueGrowthPct: growthPct(revenue, revenuePrior),
    netIncome, netIncomePrior,
    earningsGrowthPct: growthPct(netIncome, netIncomePrior),
    grossMarginPct: marginPct(latest(gp)?.val ?? null, revenue),
    operatingMarginPct: marginPct(latest(oi)?.val ?? null, revenue),
    netMarginPct: marginPct(netIncome, revenue),
    epsDiluted: latest(eps)?.val ?? null,
    epsFiled: latest(eps)?.filed ?? null,
    sharesOutstanding: shares?.val ?? null,
    sharesAsOf: shares?.end ?? null,
    assets: assets?.val ?? null,
    liabilities: liabilities?.val ?? null,
    equity: equity?.val ?? null,
    debtToEquity: liabilities && equity && liabilities.end === equity.end && equity.val !== 0 ? liabilities.val / equity.val : null,
  };
}

// Compact human-readable amounts for the prompt (real figures only).
function money(n: number | null): string | null {
  if (n == null || !Number.isFinite(n)) return null;
  const abs = Math.abs(n);
  if (abs >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  return `$${n.toFixed(0)}`;
}
const pct1 = (n: number | null): string | null => (n == null || !Number.isFinite(n) ? null : `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`);

// Build the prompt-injection block. Only real, filed/derived figures appear; a
// missing metric is simply omitted (never guessed). Returns "" if nothing usable.
export function formatFundamentals(f: Fundamentals, v: Valuation | null): string {
  const rows: string[] = [];
  const fyLabel = f.fiscalYear ? `FY${f.fiscalYear}` : "latest FY";
  if (f.revenue != null) rows.push(`- Revenue (${fyLabel}): ${money(f.revenue)}${f.revenueGrowthPct != null ? ` (${pct1(f.revenueGrowthPct)} YoY)` : ""}`);
  if (f.netIncome != null) rows.push(`- Net income (${fyLabel}): ${money(f.netIncome)}${f.earningsGrowthPct != null ? ` (${pct1(f.earningsGrowthPct)} YoY)` : ""}`);
  if (f.grossMarginPct != null) rows.push(`- Gross margin: ${f.grossMarginPct.toFixed(1)}%`);
  if (f.operatingMarginPct != null) rows.push(`- Operating margin: ${f.operatingMarginPct.toFixed(1)}%`);
  if (f.netMarginPct != null) rows.push(`- Net margin: ${f.netMarginPct.toFixed(1)}%`);
  const leftOut = (what: string, s: Split) => rows.push(`- ${what}: left out. The shares split ${s.ratio} on ${s.date}, after this was filed, so the filed figure no longer matches today's price. Do not work it out from the filings.`);
  if (v?.epsSplit) leftOut("Diluted EPS, P/E and PEG", v.epsSplit);
  else if (f.epsDiluted != null) rows.push(`- Diluted EPS (${fyLabel}): $${f.epsDiluted.toFixed(2)}`);
  if (f.debtToEquity != null) rows.push(`- Liabilities/equity: ${f.debtToEquity.toFixed(2)}×`);
  if (v?.sharesSplit) leftOut("Market cap", v.sharesSplit);
  else if (v?.marketCap != null) rows.push(`- Market cap (live price × shares): ${money(v.marketCap)}`);
  if (v?.peTrailing != null) rows.push(`- Trailing P/E (live price ÷ EPS): ${v.peTrailing.toFixed(1)}×`);
  if (v?.pegRatio != null) rows.push(`- PEG (P/E ÷ ${v.pegBasis} growth): ${v.pegRatio.toFixed(2)}`);
  if (!rows.length) return "";
  return `\n\nREAL FUNDAMENTALS for the FUNDAMENTAL & VALUATION lenses — from SEC EDGAR XBRL filings${f.asOf ? ` (balance sheet as of ${f.asOf})` : ""}, market ratios from the live price. These are FILED figures: use THEM, do not substitute web-searched estimates, and do not invent alternatives:\n${rows.join("\n")}`;
}

// ---------- fetching ----------

const UA_TIMEOUT_MS = 5000;
// Combine an optional caller signal with the per-request timeout so a deadline
// upstream (analyze's fundamentals race) actually CANCELS the SEC fetch instead
// of leaving it running and billing function-seconds for a discarded result.
function secSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(UA_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
/** The data, or null when the SEC has no such page. A refusal or an outage throws. */
async function secJson<T>(url: string, signal?: AbortSignal, keepSeconds?: number): Promise<T | null> {
  const res = await fetch(url, { headers: SEC_HEADERS, signal: secSignal(signal), ...(keepSeconds ? { next: { revalidate: keepSeconds } } : { cache: "no-store" as const }) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`SEC request failed (${res.status})`);
  return (await res.json()) as T;
}

// SEC's master mapping (cached ~24h), indexed three ways: ticker -> CIK, the
// set of tickers that actually exist, and company NAME -> ticker.
//
// The last two are new, and they exist because "Nike" is not a ticker. The
// syntactic extractor turns it into "NIKE", which is symbol-SHAPED and resolves
// to nothing — so the price fetch and the filings fetch both returned null, both
// context blocks silently vanished from the prompt, and the model filled the gap
// from memory with year-old figures. A guess that resolves to nothing is the
// same class of bug as one that resolves to the wrong company; the fix for both
// is to check candidates against the real universe of listed symbols.
interface SecIndex { at: number; cik: Map<string, string>; byName: Map<string, string>; list: Company[] }
let secIndex: SecIndex | null = null;
const MAP_TTL_MS = 24 * 60 * 60 * 1000;

// Legal suffixes a person never types. Stripped from the END only: a leading
// "Co" is part of the name ("Co Diagnostics"), a trailing one is not
// ("Coca-Cola Co"). Applied repeatedly, so "Alphabet Inc. Class A" reduces the
// same way "Alphabet" does.
const TRAILING_NOISE = /\s+(the|inc|incorporated|corp|corporation|co|company|companies|plc|ltd|limited|holding|holdings|group|sa|nv|ag|se|lp|llc|trust|adr|ads|class\s+[a-c])$/;

/** Company name -> lookup key. Both sides of the comparison go through this. */
export function nameKey(raw: string): string {
  let k = String(raw).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  for (;;) {
    const next = k.replace(TRAILING_NOISE, "").trim();
    if (next === k) return k;
    k = next;
  }
}

// One download at a time, however many callers want it: naming a hundred
// followed names on a cold instance must not ask the SEC for the same megabyte a
// hundred times. After a failure everyone makes do without for a moment.
let secLoading: Promise<SecIndex | null> | null = null;
let secFailedAt = 0;
const SEC_RETRY_MS = 30_000;

/** The register, or what we have of it. A caller whose deadline passes stops waiting; the download carries on for the rest. */
async function loadSecIndex(signal?: AbortSignal): Promise<SecIndex | null> {
  if (secIndex && Date.now() - secIndex.at <= MAP_TTL_MS) return secIndex;
  if (Date.now() - secFailedAt < SEC_RETRY_MS) return secIndex;
  secLoading ??= fetchSecIndex().finally(() => { secLoading = null; });
  if (!signal) return secLoading;
  if (signal.aborted) return secIndex;
  const loading = secLoading;
  return new Promise((resolve) => {
    const stop = () => resolve(secIndex);
    signal.addEventListener("abort", stop, { once: true });
    void loading.then(resolve).finally(() => signal.removeEventListener("abort", stop));
  });
}

async function fetchSecIndex(): Promise<SecIndex | null> {
  // Kept in the host's shared cache for a day, so a fresh server instance doesn't
  // make its first reader wait for the whole download.
  const data = await secJson<Record<string, { cik_str: number; ticker: string; title?: string }>>("https://www.sec.gov/files/company_tickers.json", undefined, MAP_TTL_MS / 1000)
    .catch(orNull("SEC register"));
  if (!data) { secFailedAt = Date.now(); return secIndex; }   // a stale index beats no index
  const cik = new Map<string, string>();
  const byName = new Map<string, string>();
  const ambiguous = new Set<string>();
  const list: Company[] = [];
  for (const row of Object.values(data)) {
    if (!row?.ticker || row.cik_str == null) continue;
    const t = String(row.ticker).toUpperCase();
    cik.set(t, String(row.cik_str).padStart(10, "0"));
    if (row.title) list.push({ symbol: t, name: companyName(String(row.title), t) });
    const k = row.title ? nameKey(String(row.title)) : "";
    if (!k) continue;
    const prior = byName.get(k);
    // Two different companies reducing to the same name is not something to
    // pick a winner for — an ambiguous name resolves to nothing, and the
    // caller says so, rather than silently analysing the wrong issuer.
    if (prior && prior !== t) { ambiguous.add(k); continue; }
    byName.set(k, t);
  }
  for (const k of ambiguous) byName.delete(k);
  secIndex = { at: Date.now(), cik, byName, list };
  return secIndex;
}

export async function cikForTicker(rawTicker: string, signal?: AbortSignal): Promise<string | null> {
  const t = rawTicker.trim().toUpperCase();
  if (!t) return null;
  const idx = await loadSecIndex(signal);
  if (!idx) return null;
  return idx.cik.get(t) ?? idx.cik.get(t.replace(/\./g, "-")) ?? null;
}

/** Every listed company, largest first as the SEC orders them. Empty when the register can't be reached. */
export async function companyList(signal?: AbortSignal): Promise<Company[]> {
  return (await loadSecIndex(signal))?.list ?? [];
}

/** Does the SEC actually list this symbol? Rejects name-shaped guesses like "NIKE". */
export async function isKnownTicker(rawTicker: string, signal?: AbortSignal): Promise<boolean> {
  return (await cikForTicker(rawTicker, signal)) != null;
}

/** "Nike" -> "NKE". Null when the name is not a US-listed company, or is ambiguous. */
export async function tickerForName(rawName: string, signal?: AbortSignal): Promise<string | null> {
  const k = nameKey(rawName || "");
  if (!k) return null;
  const idx = await loadSecIndex(signal);
  return idx?.byName.get(k) ?? null;
}

// Pull one us-gaap (or dei) concept's observations. A company can move a line from
// one tag to another, so of the candidates the one reported most recently is used;
// on a tie, the first. Throws when one can't be read: an older tag must not stand in for it.
interface ConceptResponse { units?: Record<string, XbrlPoint[]> }
async function concept(cik: string, tags: string[], unit: string, signal?: AbortSignal, taxonomy = "us-gaap"): Promise<XbrlPoint[] | undefined> {
  let best: XbrlPoint[] | undefined, newest = "";
  for (const tag of tags) {
    const data = await secJson<ConceptResponse>(`https://data.sec.gov/api/xbrl/companyconcept/CIK${cik}/${taxonomy}/${tag}.json`, signal);
    const points = data?.units?.[unit];
    const end = annualSeries(points)[0]?.end ?? latestInstant(points)?.end ?? "";
    if (end > newest) { best = points; newest = end; }
  }
  return best;
}

const fundCache = new Map<string, { at: number; data: Fundamentals | null }>();
const FUND_TTL_MS = 12 * 60 * 60 * 1000; // fundamentals change quarterly
const fresh = (at: number) => Date.now() - at < FUND_TTL_MS;

// Real fundamentals for a US-listed ticker, or null (non-US / unmatched / failure
// → the lens falls back to web search). Two cache layers: an in-process L1 and,
// when a `read` client is passed, a shared DB L2 (ticker_fundamentals) so a
// ticker's SEC facts are fetched at most once/TTL across ALL serverless
// instances instead of every cold instance re-downloading the ~1MB CIK map + 9
// concept calls. `signal` lets a caller's deadline cancel the SEC fetch.
export async function getFundamentals(rawTicker: string, read?: SupabaseClient, signal?: AbortSignal): Promise<Fundamentals | null> {
  const ticker = rawTicker.trim().toUpperCase();
  if (!ticker) return null;
  const cached = fundCache.get(ticker);
  if (cached && fresh(cached.at)) return cached.data;

  // L2: shared DB cache. Read via the caller's client; write-through via admin
  // (RLS makes ticker_fundamentals read-only to normal clients).
  if (read) {
    try {
      const { data } = await read.from("ticker_fundamentals").select("facts,fetched_at").eq("ticker", ticker).maybeSingle();
      if (data && fresh(new Date(String(data.fetched_at)).getTime())) {
        const facts = (data.facts ?? null) as Fundamentals | null;
        fundCache.set(ticker, { at: Date.now(), data: facts });
        return facts;
      }
    } catch { /* table missing / unreadable → fetch live */ }
  }

  const cik = await cikForTicker(ticker, signal);
  if (!cik) return null;

  let failure: unknown = null;
  const line = (tags: string[], unit: string, taxonomy?: string) =>
    concept(cik, tags, unit, signal, taxonomy).catch((err) => { failure ??= err; return undefined; });
  const [revenue, netIncome, grossProfit, operatingIncome, eps, shares, assets, liabilities, equity] = await Promise.all([
    line(["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax"], "USD"),   // contracts can be only part of the total
    line(["NetIncomeLoss"], "USD"),
    line(["GrossProfit"], "USD"),
    line(["OperatingIncomeLoss"], "USD"),
    line(["EarningsPerShareDiluted"], "USD/shares"),
    line(["EntityCommonStockSharesOutstanding"], "shares", "dei"),
    line(["Assets"], "USD"),
    line(["Liabilities"], "USD"),
    line(["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"], "USD"),
  ]);

  const data = assembleFundamentals(ticker, cik, { revenue, netIncome, grossProfit, operatingIncome, eps, shares, assets, liabilities, equity });
  // Good enough for this report, but not to be kept for everyone's next twelve hours.
  if (failure) { swallowed(`fundamentals: ${ticker}`, failure); return data; }
  fundCache.set(ticker, { at: Date.now(), data });
  if (read) {
    try { await createAdminClient().from("ticker_fundamentals").upsert({ ticker, facts: data, fetched_at: new Date().toISOString() }); }
    catch { /* cache write is best-effort */ }
  }
  return data;
}
