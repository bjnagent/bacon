// The day's price levels for the desk, each with the date it is from.
//
// The brief used to be handed FRED's oil, gas, copper and FX readings, which are
// days (copper: a month) behind, under a heading that said nothing about dates,
// and it told readers they were today's. These come from the daily series the
// charts use, so the desk and the screen quote the same close.

import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveInstrument, type ResolvedInstrument } from "./instruments";
import type { DailySeries } from "./market";
import { formatMove, formatPrice } from "./marketTypes";
import { getCachedSeriesMany } from "./priceCache";

export type LevelGroup = "market" | "commodity" | "fx" | "crypto";

export interface Level {
  group: LevelGroup;
  label: string;
  /** The symbol an idea on it should use. */
  symbol: string;
  /** Formatted, with its unit. */
  value: string;
  asOf: string;
  /** Move over the last session, and over the last 21; formatted, null without the history. */
  session: string | null;
  month: string | null;
}

const WATCHED: [LevelGroup, string, string?][] = [
  ["market", "^GSPC"], ["market", "^NDX"], ["market", "^RUT"], ["market", "^VIX"], ["market", "^TNX"],
  ["commodity", "CL=F"], ["commodity", "BZ=F"], ["commodity", "NG=F"], ["commodity", "GC=F"], ["commodity", "SI=F"], ["commodity", "HG=F"],
  // Written the way the desk writes a pair; the resolver knows what prices it.
  ["fx", "JPY=X", "USD/JPY"], ["fx", "EURUSD=X", "EUR/USD"], ["fx", "GBPUSD=X", "GBP/USD"], ["fx", "DX=F"],
  ["crypto", "BTC-USD"], ["crypto", "ETH-USD"],
];
export const LEVEL_SYMBOLS = WATCHED.map(([, s]) => s);
const MONTH_BARS = 21;

function move(ins: ResolvedInstrument, series: DailySeries, back: number): string | null {
  const now = series.bars[0]?.close, then = series.bars[back]?.close;
  if (!(now > 0) || !(then > 0)) return null;
  // A yield's move is in points; "+1.2%" of a yield means nothing to a reader.
  return ins.kind === "rate" ? `${formatMove(now - then, "pt")} points` : formatMove((now / then - 1) * 100);
}

/** Pure: the levels a set of cached series supports. One without a close is left out. */
export function levelsFrom(series: Map<string, DailySeries>): Level[] {
  const out: Level[] = [];
  for (const [group, priced, written] of WATCHED) {
    const ins = resolveInstrument(priced), s = series.get(priced), last = s?.bars[0];
    if (!ins || !s || !last) continue;
    out.push({
      group, label: ins.label, symbol: written ?? priced, value: formatPrice(last.close, ins.unit, ins.decimals), asOf: last.date,
      session: move(ins, s, 1), month: move(ins, s, MONTH_BARS),
    });
  }
  return out;
}

/** The levels, through the shared price cache. Empty when nothing could be read. */
export const getLevels = async (sb: SupabaseClient): Promise<Level[]> => levelsFrom(await getCachedSeriesMany(sb, LEVEL_SYMBOLS));
