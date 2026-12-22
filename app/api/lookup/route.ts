import { NextResponse } from "next/server";
import { requireUser, isResponse } from "@/lib/api";
import { matchCompanies, type LookupResponse } from "@/lib/companies";
import { companyList } from "@/lib/fundamentals";

// Company names → tickers, from the SEC's register. No AI and no allowance.
// An unreachable register answers "no matches": the typed text still opens.
export const maxDuration = 15;

export async function GET(req: Request) {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 60);
  const list = q ? await companyList(req.signal) : [];
  const body: LookupResponse = { q, matches: matchCompanies(list, q) };
  return NextResponse.json(body, { headers: { "Cache-Control": list.length ? "private, max-age=86400" : "no-store" } });
}
