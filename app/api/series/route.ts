import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser, isResponse, badRequest } from "@/lib/api";
import { needsClass, resolveInstrument, type ResolvedInstrument } from "@/lib/instruments";
import { swallowed } from "@/lib/log";
import type { SeriesResponse } from "@/lib/marketTypes";
import { getCachedSeriesMany } from "@/lib/priceCache";
import { getQuote, type Quote } from "@/lib/quotes";
import { toPriceSeries } from "@/lib/series";

export const maxDuration = 60;

const MAX_SYMBOLS = 30;
const DEFAULT_DAYS = 120, MIN_DAYS = 20, MAX_DAYS = 260;
/** Tickers, pairs, futures and indices. Anything else never reaches a provider. */
const SYMBOL_RE = /^[A-Z0-9.^=/&:$ -]{1,24}$/;

/**
 * "CL" is Colgate or crude depending on what the member filed it as, and the
 * UI asks by symbol alone. Their own watchlist knows, so ask it — only for the
 * few letters that are genuinely two things.
 */
async function classesFor(sb: SupabaseClient, symbols: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ask = symbols.filter(needsClass);
  if (!ask.length) return out;
  try {
    const { data } = await sb.from("watchlist").select("symbol,asset_class").in("symbol", ask);
    for (const r of (data ?? []) as { symbol: string; asset_class: string }[]) out.set(r.symbol.toUpperCase(), r.asset_class);
  } catch (err) { swallowed("series: watchlist classes", err); }
  return out;
}

// GET /api/series?symbols=A,B&days=120 — daily closes for up to 30 symbols, with
// the last price, its move and its usual range. Closes come from the shared DB
// cache; coins also get a live last price. A symbol we can't identify or can't
// price is simply absent: one failure never costs the others.
export async function GET(req: Request) {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;

  const q = new URL(req.url).searchParams;
  const asked = [...new Set((q.get("symbols") ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const symbols = asked.filter((s) => SYMBOL_RE.test(s)).slice(0, MAX_SYMBOLS);
  if (asked.length && !symbols.length) return badRequest("No valid symbols in the request.");
  const n = Math.trunc(Number(q.get("days") ?? DEFAULT_DAYS));
  const days = Math.min(MAX_DAYS, Math.max(MIN_DAYS, Number.isFinite(n) && n > 0 ? n : DEFAULT_DAYS));

  const classes = await classesFor(auth.sb, symbols);
  const resolved = symbols
    .map((symbol) => ({ symbol, ins: resolveInstrument(symbol, null, classes.get(symbol)) }))
    .filter((r): r is { symbol: string; ins: ResolvedInstrument } => !!r.ins);

  const coins = [...new Set(resolved.filter((r) => r.ins.kind === "crypto").map((r) => r.ins.priced))];
  const [series, live] = await Promise.all([
    getCachedSeriesMany(auth.sb, resolved.map((r) => r.ins.priced)),
    Promise.all(coins.map(async (c) => [c, await getQuote(c).catch(() => null)] as [string, Quote | null])).then((e) => new Map(e)),
  ]);

  const body: SeriesResponse = { series: {} };
  for (const { symbol, ins } of resolved) {
    const s = toPriceSeries(symbol, ins, series.get(ins.priced), days, live.get(ins.priced));
    if (s) body.series[symbol] = s;
  }
  // Closes change once a day; a price labelled "live" must still be live when shown.
  const anyLive = Object.values(body.series).some((s) => s.live);
  return NextResponse.json(body, { headers: { "Cache-Control": anyLive ? "private, max-age=15" : "private, max-age=300" } });
}
