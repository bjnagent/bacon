// What the morning email is built from: the brief as the app shows it, and the
// prices beside each idea.

import type { SupabaseClient } from "@supabase/supabase-js";
import { HISTORY_BRIEFS, toDailyBrief, type BriefRow } from "@/lib/briefView";
import type { PriceMap } from "@/lib/email";
import { resolveInstrument, type ResolvedInstrument } from "@/lib/instruments";
import { swallowed } from "@/lib/log";
import type { DailyBrief } from "@/lib/marketTypes";
import { getCachedSeriesMany } from "@/lib/priceCache";
import { toPriceSeries } from "@/lib/series";

/** Prices are a nicety in this email, so they get this long and no longer. */
const PRICE_WAIT_MS = 3_000;
/** Closes per idea: enough to reach back to the day a standing idea was flagged. */
const PRICE_DAYS = 120;

/**
 * The saved brief, compared with the member's earlier ones so the email can say
 * what changed. Entry, stop and size are always stripped, the operator's own
 * account included: an inbox is not a private place to keep them.
 */
export async function briefForEmail(admin: SupabaseClient, userId: string, saved: BriefRow): Promise<DailyBrief> {
  let previous: BriefRow[] = [];
  try {
    const { data, error } = await admin.from("daily_briefs").select("id,brief_date,created_at,intro,caveat,items,kill_alert")
      .eq("user_id", userId).lt("brief_date", saved.brief_date).order("brief_date", { ascending: false }).limit(HISTORY_BRIEFS);
    if (error) throw error;
    previous = (data ?? []) as BriefRow[];
  } catch (err) { swallowed("brief email: earlier briefs", err); }
  return toDailyBrief(saved, previous, { levels: false });
}

/** Prices for the brief's own ideas, keyed by Idea.symbol. Empty when they fail or are slow: the email goes out either way. */
export async function pricesForEmail(admin: SupabaseClient, brief: DailyBrief): Promise<PriceMap> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<PriceMap>((resolve) => { timer = setTimeout(() => resolve({}), PRICE_WAIT_MS); });
  const load = async (): Promise<PriceMap> => {
    const wanted = new Map<string, ResolvedInstrument>();
    for (const o of brief.items) {
      const ins = resolveInstrument(o.symbol);
      // The email words every move as a percentage, which is wrong for a yield.
      if (o.symbol && ins && ins.kind !== "rate") wanted.set(o.symbol, ins);
    }
    const series = await getCachedSeriesMany(admin, [...wanted.values()].map((i) => i.priced));
    const out: PriceMap = {};
    for (const [symbol, ins] of wanted) {
      const s = toPriceSeries(symbol, ins, series.get(ins.priced), PRICE_DAYS);
      if (s) out[symbol] = s;
    }
    return out;
  };
  try { return await Promise.race([load(), late]); }
  catch (err) { swallowed("brief email: prices", err); return {}; }
  finally { clearTimeout(timer); }
}
