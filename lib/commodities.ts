// Commodity and FX levels from FRED (Federal Reserve Bank of St. Louis): the
// FALLBACK for the brief when the daily price tape (lib/levels) can't be read.
//
// It is second choice because of its dates. FRED's oil, gas and FX series lag by
// five to ten days, and its copper series is a MONTHLY average, which the brief
// once reported as copper falling 9.65% "today" for three days running. Every
// level therefore leaves here with its own date, and lib/brief says which ones
// are monthly.
//
// What an instrument IS, and what it is graded on, lives in lib/instruments.

const KEY = process.env.FRED_API_KEY;
export function commoditiesEnabled(): boolean {
  return !!KEY;
}

interface Instrument {
  key: string;
  series: string;      // FRED series id
  label: string;       // display label
  unit: string;        // suffix shown after the level, e.g. " $/bbl" ("" for FX)
  decimals: number;
  kind: "commodity" | "fx";
  /** One reading a month, dated the 1st of the month it averages. */
  monthly?: boolean;
}

// A few liquid majors: enough context for the synthesis without a sprawling fetch.
const INSTRUMENTS: Instrument[] = [
  { key: "wti",    series: "DCOILWTICO",   label: "WTI crude",   unit: " $/bbl",   decimals: 2, kind: "commodity" },
  { key: "brent",  series: "DCOILBRENTEU", label: "Brent crude", unit: " $/bbl",   decimals: 2, kind: "commodity" },
  { key: "natgas", series: "DHHNGSP",      label: "Nat gas",     unit: " $/MMBtu", decimals: 2, kind: "commodity" },
  { key: "copper", series: "PCOPPUSDM",    label: "Copper",      unit: " $/mt",    decimals: 0, kind: "commodity", monthly: true },
  { key: "eur",    series: "DEXUSEU",      label: "EUR/USD",     unit: "",         decimals: 4, kind: "fx" },
  { key: "gbp",    series: "DEXUSUK",      label: "GBP/USD",     unit: "",         decimals: 4, kind: "fx" },
  { key: "jpy",    series: "DEXJPUS",      label: "USD/JPY",     unit: "",         decimals: 2, kind: "fx" },
];

export interface InstrumentQuote { key: string; label: string; value: string; unit: string; changePct: string | null; asOf: string; kind: "commodity" | "fx" }

/** By key, not a stored field, so a bundle cached before this existed is read correctly too. */
export const isMonthlyLevel = (key: string): boolean => INSTRUMENTS.some((i) => i.key === key && !!i.monthly);

const fmtLevel = (n: number, decimals: number) => n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

interface Obs { date: string; value: number }

// FRED observations for one series, newest-first. Returns [] (never throws) so a
// single unavailable series can't sink the whole feed.
async function fredSeries(id: string, limit: number): Promise<Obs[]> {
  if (!KEY) return [];
  const u = new URL("https://api.stlouisfed.org/fred/series/observations");
  u.searchParams.set("series_id", id);
  u.searchParams.set("api_key", KEY);
  u.searchParams.set("file_type", "json");
  u.searchParams.set("sort_order", "desc");
  u.searchParams.set("limit", String(limit));
  // Bounded so a slow/hung FRED degrades to empty instead of stalling the caller.
  const res = await fetch(u, { cache: "no-store", signal: AbortSignal.timeout(5000) });
  if (!res.ok) return [];
  const data = await res.json();
  return ((data.observations ?? []) as { date: string; value: string }[])
    .filter((o) => o.value !== "." && o.value !== "")
    .map((o) => ({ date: o.date, value: Number(o.value) }))
    .filter((o) => Number.isFinite(o.value));
}

// --- Signal feed (current levels + move vs prior observation) ---
let quoteCache: { at: number; data: { commodities: InstrumentQuote[]; fx: InstrumentQuote[] } } | null = null;
const QUOTE_TTL_MS = 6 * 60 * 60 * 1000; // commodity/FX marks move daily at most for these series

export async function getCommodityFxSignals(): Promise<{ commodities: InstrumentQuote[]; fx: InstrumentQuote[] }> {
  const empty = { commodities: [], fx: [] };
  if (!KEY) return empty;
  if (quoteCache && Date.now() - quoteCache.at < QUOTE_TTL_MS) return quoteCache.data;
  const quotes = await Promise.all(INSTRUMENTS.map(async (ins): Promise<InstrumentQuote | null> => {
    const obs = await fredSeries(ins.series, 5).catch(() => [] as Obs[]);
    if (!obs.length) return null;
    const latest = obs[0], prior = obs[1];
    const chg = prior && prior.value ? (latest.value / prior.value - 1) * 100 : null;
    return {
      key: ins.key, label: ins.label, value: fmtLevel(latest.value, ins.decimals), unit: ins.unit,
      changePct: chg == null ? null : `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`, asOf: latest.date, kind: ins.kind,
    };
  }));
  const ok = quotes.filter((q): q is InstrumentQuote => !!q);
  const out = { commodities: ok.filter((q) => q.kind === "commodity"), fx: ok.filter((q) => q.kind === "fx") };
  if (ok.length) quoteCache = { at: Date.now(), data: out };
  return out;
}
