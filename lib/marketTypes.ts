// The shapes that cross the wire between the market-data routes and the UI.
// Types only (plus tiny pure formatters): safe to import from client and server.
//
// One rule runs through all of them: a number always travels with the date it
// is FROM. Every price, move and macro reading carries `asOf`, and nothing here
// says "today" on its own authority — the UI labels a figure from its date.

export type InstrumentKind = "equity" | "etf" | "index" | "fx" | "commodity" | "crypto" | "rate";

/** One daily close. Series are always oldest → newest. */
export interface SeriesPoint { d: string; c: number }

/**
 * Where the price usually goes from here: an 80% band from the name's own
 * daily volatility (lib/forecast). Not a view — the range it covers if nothing
 * happens. Drawn as the cone after the last price.
 */
export interface UsualRange {
  lo: number;
  mid: number;
  hi: number;
  /** Trading sessions ahead, and the calendar date that lands on. */
  sessions: number;
  until: string;
}

export interface PriceSeries {
  /** The symbol as asked for, upper-cased. */
  symbol: string;
  /** What was actually priced (e.g. "JPY=X" for "USD/JPY"). */
  priced: string;
  label: string;
  kind: InstrumentKind;
  /** "$" for dollar prices, "%" for rates, "" for index points and FX. */
  unit: "$" | "%" | "";
  decimals: number;
  points: SeriesPoint[];
  last: number;
  /** Close-over-close (24h for live crypto). Null when there's no prior close. */
  change: number | null;
  changePct: number | null;
  /** YYYY-MM-DD of the last close, or an ISO timestamp when `live`. */
  asOf: string;
  live: boolean;
  source: string;
  usual: UsualRange | null;
}

/** GET /api/series?symbols=A,B&days=120 — unknown symbols are simply absent. */
export interface SeriesResponse { series: Record<string, PriceSeries> }

/** Where the US session stands, computed from the exchange calendar. */
export interface MarketClock {
  /** Today in New York, YYYY-MM-DD. */
  today: string;
  /** The most recent COMPLETED US session. */
  lastSession: string;
  isOpen: boolean;
  /** Ready to print next to a price: "Friday's close", "Today's close", "Dec 18 close". */
  closeLabel: string;
}

export interface TapeItem {
  key: string;
  label: string;
  value: number;
  unit: "$" | "%" | "";
  decimals: number;
  /** Percent move, except for rates where it is in percentage points. */
  change: number | null;
  changeUnit: "%" | "pt";
  asOf: string;
  live: boolean;
  /** ~30 closes, oldest → newest. */
  spark: number[];
  /** What Look up opens for this item, if anything. */
  symbol: string | null;
}

/** GET /api/market */
export interface MarketResponse { clock: MarketClock; tape: TapeItem[] }

// ---------- the brief ----------

export type IdeaStatus = "new" | "standing" | "changed";

export interface Idea {
  id: string;
  /** Company or asset, short: "Frontline", never a sentence. */
  name: string;
  /** The one symbol this idea is priced and graded on; null when it has none. */
  symbol: string | null;
  /** The ticker as written by the desk (display); "" when none. */
  ticker: string;
  cls: string;
  horizon: string;
  /** "Accumulate", and the few words after it. */
  verb: string;
  hook: string;
  thesis: string;
  signals: string[];
  target: string;
  confirm: string;
  kill: string;
  /** Advice mode only. */
  entry?: string;
  stop?: string;
  size?: string;
  /** Against the previous briefs. */
  status: IdeaStatus;
  /** First brief date of the current unbroken run, and how many briefs long it is. */
  firstFlagged: string;
  run: number;
  /** When status is "changed": the verb it replaced. */
  prevVerb?: string;
}

export interface DroppedIdea {
  name: string;
  ticker: string;
  symbol: string | null;
  verb: string;
  firstFlagged: string;
}

export interface BriefChanges {
  /** Date of the brief this one is compared with; null when there is none. */
  since: string | null;
  newCount: number;
  standingCount: number;
  dropped: DroppedIdea[];
  /** Kill conditions met since then. */
  killed: { ticker: string; symbol: string | null; why: string }[];
}

export interface DailyBrief {
  id: string | null;
  /** YYYY-MM-DD the brief is for; null when there is no brief yet. */
  briefDate: string | null;
  generatedAt: string | null;
  /** One line, about 14 words: the day's read. */
  headline: string | null;
  /** The two or three sentences under it. */
  read: string | null;
  caveat: string | null;
  items: Idea[];
  changes: BriefChanges | null;
}

/** GET /api/brief */
export interface DailyBriefResponse { brief: DailyBrief; house: boolean }

// ---------- formatting (shared, so a price reads the same everywhere) ----------

/** "$24.18", "4.99%", "6,812.40", "$0.0231" — precision scales with size. */
export function formatPrice(n: number, unit: "$" | "%" | "" = "$", decimals?: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const dp = decimals ?? (abs >= 10_000 ? 0 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6);
  const s = abs.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const sign = n < 0 ? "−" : "";
  if (unit === "$") return `${sign}$${s}`;
  return unit === "%" ? `${sign}${s}%` : `${sign}${s}`;
}

/** "+1.8%", "−0.4%", "0.0%"; a true minus sign, so columns line up. */
export function formatMove(n: number | null | undefined, unit: "%" | "pt" = "%"): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const dp = unit === "pt" ? 2 : Math.abs(n) >= 100 ? 0 : 1;
  const r = Number(Math.abs(n).toFixed(dp));
  const sign = r === 0 ? "" : n > 0 ? "+" : "−";
  return `${sign}${r.toFixed(dp)}${unit === "pt" ? "" : "%"}`;
}

/** Percent move between two prices; null unless both are real and positive. */
export function movePct(from: number | null | undefined, to: number | null | undefined): number | null {
  if (from == null || to == null || !(from > 0) || !(to > 0)) return null;
  return (to / from - 1) * 100;
}

/** Close on `date`, or the nearest earlier one. Points are oldest → newest. */
export function closeAt(points: SeriesPoint[], date: string): SeriesPoint | null {
  for (let i = points.length - 1; i >= 0; i--) if (points[i].d <= date) return points[i];
  return null;
}
