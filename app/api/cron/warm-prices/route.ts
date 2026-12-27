import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCronRequest } from "@/lib/cronAuth";
import { resolveInstrument } from "@/lib/instruments";
import { LEVEL_SYMBOLS } from "@/lib/levels";
import { getCachedSeriesMany } from "@/lib/priceCache";
import { TAPE_SYMBOLS } from "@/lib/series";
import type { StoredBriefItem } from "@/lib/brief";

export const maxDuration = 300;

// Pre-warm the shared price cache before the brief is written and again after the
// US close: the market tape and the brief's price levels, then everything in
// recent briefs and watchlists, fetched ONCE and written through, so the next
// reader gets charts from our own DB instead of waiting on an external source.
// Idempotent: a series that already holds the last completed session is not
// fetched again.
const MAX_SYMBOLS = 100;
const MAX_PER_ACCOUNT = 10;

export async function GET(req: Request) {
  if (!isCronRequest(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();

  // First in, so the cap can never push out what every screen shows.
  const symbols = new Set<string>(["SPY", ...TAPE_SYMBOLS, ...LEVEL_SYMBOLS]);
  /** Adds what one source holds, a few names per account so no one account can use up the run. */
  const adder = () => {
    const taken = new Map<string, number>();
    return (user: string, o: { ticker?: string; name?: string; cls?: string } | null) => {
      if ((taken.get(user) ?? 0) >= MAX_PER_ACCOUNT) return;
      try {
        const ins = resolveInstrument(o?.ticker, o?.name, o?.cls);
        if (!ins || symbols.has(ins.priced)) return;
        symbols.add(ins.priced);
        taken.set(user, (taken.get(user) ?? 0) + 1);
      } catch { /* old JSON: one odd item can't cost the rest */ }
    };
  };
  // Neither date may be ahead of now: "newest first" would put such rows in front of everyone's.
  const now = new Date().toISOString();
  try {
    const add = adder();
    const { data: briefs } = await admin.from("daily_briefs").select("user_id,items").lte("brief_date", now.slice(0, 10)).order("brief_date", { ascending: false }).limit(60);
    for (const b of briefs ?? []) for (const o of (Array.isArray(b.items) ? b.items : []) as (StoredBriefItem | null)[]) add(b.user_id, o);
  } catch { /* briefs optional */ }
  try {
    const add = adder();
    // Bounded: a full-table read of every user's watchlist, only to keep the
    // first hundred symbols, grows with the user base.
    // Bias to recently-touched names, which are the ones users will re-price.
    const { data: wl } = await admin.from("watchlist").select("user_id,symbol,asset_class").or(`last_scan_at.is.null,last_scan_at.lte."${now}"`)
      .order("last_scan_at", { ascending: false, nullsFirst: false }).limit(500);
    for (const w of wl ?? []) add(w.user_id, { ticker: w.symbol, cls: w.asset_class });
  } catch { /* watchlist optional */ }

  const list = [...symbols].slice(0, MAX_SYMBOLS);
  // Reach ~300 days back so the cached history covers old flag dates + MA windows.
  const since = new Date(Date.now() - 300 * 86_400_000).toISOString().slice(0, 10);
  const warmed = (await getCachedSeriesMany(admin, list, since)).size;
  return NextResponse.json({ ok: true, tickers: list.length, warmed, failed: list.length - warmed });
}
