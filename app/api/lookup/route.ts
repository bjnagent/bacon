import { NextResponse } from "next/server";
import { requireUser, isResponse } from "@/lib/api";
import { matchCompanies, type LookupResponse } from "@/lib/companies";
import { companyList } from "@/lib/fundamentals";
import { searchListings } from "@/lib/worldListings";

// Company names → tickers. The SEC's register first, because it lists US
// companies by size; then listings anywhere else, for what it doesn't have
// (China Mobile, most funds). No AI and no allowance. When neither answers it
// says "no matches": the typed text still opens.
export const maxDuration = 15;

export async function GET(req: Request) {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 60);
  const list = q ? await companyList(req.signal) : [];
  const us = matchCompanies(list, q);
  const exact = us[0]?.symbol === q.toUpperCase().replace(/\./g, "-");
  const world = q.length >= 2 && us.length < 4 && !exact ? await searchListings(q, req.signal) : [];
  const have = new Set(us.map((c) => c.symbol));
  const names = new Set(us.map((c) => c.name.toLowerCase()));
  // One line per company: Yahoo repeats a name for every exchange it trades on.
  const more = (world ?? []).filter((c) => !have.has(c.symbol) && !names.has(c.name.toLowerCase()) && !!names.add(c.name.toLowerCase()));
  const body: LookupResponse = { q, matches: [...us, ...more].slice(0, 6) };
  return NextResponse.json(body, { headers: { "Cache-Control": list.length && world ? "private, max-age=86400" : "no-store" } });
}
