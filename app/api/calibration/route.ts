import { requireUser, isResponse, fail } from "@/lib/api";
import { allRows } from "@/lib/allRows";
import { buildCalibrationMemo, CALIBRATION_MIN_N, type GradedCall } from "@/lib/calls";
import { callCompany, companyNamer } from "@/lib/companyNames";
import { withGradedSymbol } from "@/lib/gradedSymbol";
import { toPublicCall, type CallRecord } from "@/lib/houseRecord";
import { countedCalls, recordStats } from "@/lib/recordStats";
import type { RecordCall, RecordPayload } from "@/components/record/recordModel";

// GET: the signed-in account's own record — every call it has filed, graded or
// not, plus the calibration memo the prompts receive. This is the Record tab's
// single source: the stats, the chart and the calls list are all computed on
// the client from `calls`, so they cannot disagree with each other.
//
// Every call goes back: wins, misses, the ones too new to grade, repeats and
// voids. The Record tab may FILTER the list for reading, but the stats it shows
// are always built from this unfiltered set. The memo and the counts here use one
// call per idea (lib/recordStats), as the prompts do.

type Row = CallRecord & GradedCall & { id: string; crowded: string | null; target_err_pct: number | string | null };

const num = (v: number | string | null): number | null => {
  if (v == null) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

export async function GET() {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;
  const { sb } = auth;

  const { data, error } = await withGradedSymbol<Row[]>((col) => allRows((from, to) => sb.from("calls")
    .select(`id,instrument,action,source,conviction,target_text,crowded,created_at,horizon_date,actual_pct,bench_pct,direction_hit,target_err_pct,graded_at${col ? ",graded_symbol" : ""}`)
    .order("created_at", { ascending: false }).order("id")
    .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>));
  if (error) return fail(500, "Couldn't load your record. Please try again.", { code: "record_unavailable" });

  const rows = data ?? [];
  const named = rows.length ? await companyNamer() : () => null;
  const calls: RecordCall[] = rows.map((r) => {
    const call = toPublicCall(r);
    return { ...call, company: callCompany(named, call), id: r.id, crowded: r.crowded ?? null, targetErrPct: num(r.target_err_pct) };
  });

  // For the memo and its threshold. The screen scores the calls itself (recordModel.recordView).
  const { counted } = countedCalls(calls);

  const body: RecordPayload = {
    total: rows.length,
    graded: recordStats(calls).graded,
    finalized: counted.filter((c) => c.settled).length,
    memo: buildCalibrationMemo(counted.map((c): GradedCall => ({
      action: c.action, source: c.source, crowded: c.crowded, conviction: c.conviction,
      actual_pct: c.actualPct, bench_pct: c.benchPct, direction_hit: c.hit, target_err_pct: c.targetErrPct,
    }))),
    minGraded: CALIBRATION_MIN_N,
    calls,
  };
  return Response.json(body);
}
