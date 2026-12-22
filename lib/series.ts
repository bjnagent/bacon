// Price series and the market tape in the shape the UI draws. Pure: the routes
// fetch, this decides what the numbers are allowed to say.

import { forecastFromBars } from "./forecast";
import { barsAhead } from "./marketClock";
import { resolveInstrument, yahooOnly, type ResolvedInstrument } from "./instruments";
import type { DailySeries } from "./market";
import type { Quote } from "./quotes";
import type { PriceSeries, SeriesPoint, TapeItem, UsualRange } from "./marketTypes";

/** About a month of trading: the horizon the cone is drawn to. */
export const USUAL_SESSIONS = 21;

/**
 * How far the price usually moves in a month: the 80% band from the name's own
 * daily volatility, centred on the last price.
 *
 * No drift, on purpose. The screen calls this a yardstick from past swings, and
 * a band tilted by last year's trend would be a forecast wearing that label.
 * (lib/forecast's own bands do carry drift; those are filed and graded as such.)
 */
function usualRange(ins: ResolvedInstrument, series: DailySeries, last: number): UsualRange | null {
  const f = forecastFromBars(series.bars, USUAL_SESSIONS);
  if (!f) return null;
  const swing = f.hi / f.expected;   // exp(z·σ·√n)
  return { lo: last / swing, mid: last, hi: last * swing, sessions: USUAL_SESSIONS, until: barsAhead(ins.priced, f.baseDate, USUAL_SESSIONS) };
}

const oldestFirst = (series: DailySeries, n: number): SeriesPoint[] =>
  series.bars.slice(0, n).map((b) => ({ d: b.date, c: b.close })).reverse();

/** Null when there is no close to show: a series is never invented from a quote. */
export function toPriceSeries(symbol: string, ins: ResolvedInstrument, series: DailySeries | null | undefined, days: number, quote?: Quote | null): PriceSeries | null {
  const [latest, prior] = series?.bars ?? [];
  if (!series || !latest) return null;
  const base = {
    symbol, priced: ins.priced, label: ins.label, kind: ins.kind, unit: ins.unit, decimals: ins.decimals,
    points: oldestFirst(series, days),
  };
  if (quote?.live) {
    const pct = quote.changePct;
    return {
      ...base, last: quote.price, changePct: pct,
      change: pct == null ? null : quote.price - quote.price / (1 + pct / 100),
      asOf: quote.at, live: true, source: quote.source, usual: usualRange(ins, series, quote.price),
    };
  }
  return {
    ...base, last: latest.close,
    change: prior ? latest.close - prior.close : null,
    changePct: prior ? (latest.close / prior.close - 1) * 100 : null,
    asOf: latest.date, live: false,
    // Which keyless source answered isn't recorded for listed names; only Yahoo serves the rest.
    source: yahooOnly(ins.priced) ? "Yahoo Finance" : "daily close",
    usual: usualRange(ins, series, latest.close),
  };
}

/**
 * The tape, in reading order. Every entry is the index or contract its label
 * says, or it isn't there: an ETF's price under an index's name would be off by
 * a factor of ten and look fine.
 */
export const TAPE: { key: string; label: string; symbol: string }[] = [
  { key: "spx", label: "S&P 500", symbol: "^GSPC" },
  { key: "ndx", label: "Nasdaq 100", symbol: "^NDX" },
  { key: "us10y", label: "10-year", symbol: "^TNX" },
  { key: "gold", label: "Gold", symbol: "GC=F" },
  { key: "brent", label: "Brent", symbol: "BZ=F" },
  { key: "copper", label: "Copper", symbol: "HG=F" },
  { key: "usdjpy", label: "Dollar/yen", symbol: "JPY=X" },
  { key: "btc", label: "Bitcoin", symbol: "BTC-USD" },
  { key: "vix", label: "VIX", symbol: "^VIX" },
];
export const TAPE_SYMBOLS = TAPE.map((t) => t.symbol);
const SPARK = 30;

export function buildTape(series: Map<string, DailySeries>, quotes: Record<string, Quote | null | undefined> = {}): TapeItem[] {
  const out: TapeItem[] = [];
  for (const t of TAPE) {
    const ins = resolveInstrument(t.symbol);
    const s = ins && toPriceSeries(t.symbol, ins, series.get(t.symbol), SPARK, quotes[t.symbol]);
    if (!s) continue;
    // A yield moves in points: 4.20% to 4.25% is +0.05, not "+1.2%".
    const isRate = s.kind === "rate";
    out.push({
      key: t.key, label: t.label, value: s.last, unit: s.unit, decimals: s.decimals,
      change: isRate ? s.change : s.changePct, changeUnit: isRate ? "pt" : "%",
      asOf: s.asOf, live: s.live, spark: s.points.map((p) => p.c), symbol: t.symbol,
    });
  }
  return out;
}
