import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveInstrument } from "@/lib/instruments";
import { LEVEL_SYMBOLS } from "@/lib/levels";
import { getCachedSeriesMany } from "@/lib/priceCache";
import { TAPE_SYMBOLS } from "@/lib/series";
import type { StoredBriefItem } from "@/lib/brief";

export const maxDuration = 300;

// Pre-warm the shared price cache each morning: the market tape and the brief's
// price levels, then everything in recent briefs and watchlists, fetched ONCE and
// written through, so the first reader of the day gets charts from our own DB
// instead of waiting on an external source. Idempotent: a series that already
// holds the last completed session is not fetched again.
const MAX_SYMBOLS = 100;

export async function GET(req: Request) {
  const auth = req.headers.get("authorization");
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();

  // First in, so the cap can never push out what every screen shows.
  const symbols = new Set<string>(["SPY", ...TAPE_SYMBOLS, ...LEVEL_SYMBOLS]);
  const add = (ticker: string, name: string, cls: string) => { const ins = resolveInstrument(ticker, name, cls); if (ins) symbols.add(ins.priced); };
  try {
    const { data: briefs } = await admin.from("daily_briefs").select("items").order("brief_date", { ascending: false }).limit(60);
    for (const b of briefs ?? []) for (const o of (Array.isArray(b.items) ? b.items : []) as StoredBriefItem[]) add(o.ticker, o.name, o.cls);
  } catch { /* briefs optional */ }
  try {
    // Bounded: a full-table read of every user's watchlist, only to keep the
    // first hundred symbols, grows with the user base.
    // Bias to recently-touched names, which are the ones users will re-price.
    const { data: wl } = await admin.from("watchlist").select("symbol,asset_class").order("last_scan_at", { ascending: false, nullsFirst: false }).limit(500);
    for (const w of wl ?? []) add(w.symbol, "", w.asset_class);
  } catch { /* watchlist optional */ }

  const list = [...symbols].slice(0, MAX_SYMBOLS);
  // Reach ~300 days back so the cached history covers old flag dates + MA windows.
  const since = new Date(Date.now() - 300 * 86_400_000).toISOString().slice(0, 10);
  const warmed = (await getCachedSeriesMany(admin, list, since)).size;
  return NextResponse.json({ ok: true, tickers: list.length, warmed, failed: list.length - warmed });
}
