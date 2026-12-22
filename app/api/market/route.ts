import { NextResponse } from "next/server";
import { requireUser, isResponse } from "@/lib/api";
import { marketClock } from "@/lib/marketClock";
import type { MarketResponse } from "@/lib/marketTypes";
import { getCachedSeriesMany } from "@/lib/priceCache";
import { getQuote } from "@/lib/quotes";
import { buildTape, TAPE_SYMBOLS } from "@/lib/series";

export const maxDuration = 60;

// GET /api/market — where the US session stands, and nine prices that say what
// kind of day it was. Each carries its own date; one we can't price is left out.
export async function GET() {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;

  const [series, btc] = await Promise.all([
    getCachedSeriesMany(auth.sb, TAPE_SYMBOLS),
    getQuote("BTC-USD").catch(() => null),
  ]);
  const body: MarketResponse = { clock: marketClock(), tape: buildTape(series, { "BTC-USD": btc }) };
  // Short, because the clock flips at the bell and bitcoin may be live.
  return NextResponse.json(body, { headers: { "Cache-Control": "private, max-age=30, stale-while-revalidate=120" } });
}
