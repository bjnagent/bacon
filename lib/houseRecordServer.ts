import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { callCompany, companyNamer } from "@/lib/companyNames";
import { withGradedSymbol } from "@/lib/gradedSymbol";
import { summarise, toPublicCall, type CallRecord, type HouseSummary, type PublicCall } from "@/lib/houseRecord";
import { countedCalls, isVoidCall } from "@/lib/recordStats";

// Server-only loader, split from `lib/houseRecord.ts` for the same reason
// `lib/adminTypes.ts` is split from `lib/admin.ts`: the pure module holds the
// arithmetic and the shapes, so it stays importable from tests (and any future
// client code) without dragging the service-role client along.

export interface HouseRecord {
  configured: boolean;
  summary: HouseSummary | null;
  calls: PublicCall[];
  truncated: boolean;
}

const MAX_CALLS = 500;
const CACHE_SECONDS = 300;
/** A call this old is no longer news. Younger ones are only counted, never shown. */
const LIVE_DAYS = 30;

/** Returns `configured: false` when HOUSE_USER_ID is unset — never a fallback account. */
async function fetchHouseRecord(): Promise<HouseRecord> {
  const houseId = process.env.HOUSE_USER_ID;
  if (!houseId) return { configured: false, summary: null, calls: [], truncated: false };

  try {
    const { data, error } = await withGradedSymbol<CallRecord[]>((col) => createAdminClient()
      .from("calls")
      .select(`instrument,action,source,conviction,target_text,created_at,horizon_date,actual_pct,bench_pct,direction_hit,graded_at${col ? ",graded_symbol" : ""}`)
      .eq("user_id", houseId)
      .order("created_at", { ascending: false })
      .limit(MAX_CALLS) as unknown as PromiseLike<{ data: CallRecord[] | null; error: { message: string } | null }>);
    if (error) throw new Error(error.message);

    const named = await companyNamer();
    const all = (data ?? []).map(toPublicCall).map((c) => ({ ...c, company: callCompany(named, c) }));
    const { counted, repeats, voids } = countedCalls(all);
    const liveFrom = new Date(Date.now() - LIVE_DAYS * 86_400_000).toISOString().slice(0, 10);
    return {
      configured: true,
      // The summary counts every distinct call, including ones too new to price
      // — otherwise "filed" would silently mean "filed and priced".
      summary: { ...summarise(counted), repeats: repeats.length, voids: voids.length },
      // The list keeps the repeats and the voids, so nothing set aside is hidden.
      calls: all.filter((c) => c.actualPct != null || (isVoidCall(c) && c.calledAt < liveFrom)),
      truncated: all.length === MAX_CALLS,
    };
  } catch {
    return { configured: true, summary: null, calls: [], truncated: false };
  }
}

// /record is public and identical for every visitor, and it is the surface most
// likely to take a traffic spike — it exists to be linked from a launch post.
// Left uncached it ran one service-role query per pageview. Grading runs
// nightly, so five minutes of staleness costs nothing.
//
// Cached at the DATA layer rather than with the page's `revalidate` export, so
// the page stays dynamic. A statically generated page would be prerendered at
// build time, where the service-role key is absent — baking the "couldn't load"
// state into the first response every deploy serves.
//
// `unstable_cache` is deprecated in Next 16 in favour of `use cache`, but that
// directive requires `cacheComponents: true`, an app-wide opt-in that changes
// caching semantics on every route. That migration deserves its own change.
export const loadHouseRecord = unstable_cache(
  fetchHouseRecord,
  ["house-record"],
  { revalidate: CACHE_SECONDS, tags: ["house-record"] },
);
