import { NextResponse } from "next/server";
import { requireUser, isResponse, readJson, fail, str } from "@/lib/api";
import { recordWriter } from "@/lib/supabase/records";
import { mapClass } from "@/lib/lenses";
import { WATCH_COLUMNS } from "@/lib/types";
import { findListing, type Found, type Listing } from "@/lib/listing";
import { raceAbort } from "@/lib/raceAbort";
import { nameRows } from "./names";
import { overCap, isDuplicate } from "./caps";

export const maxDuration = 20;

/** "Couldn't find “APPL”. Did you mean Apple or Applied Materials?" */
function notListed(typed: string, near: Listing[] = []): string {
  const names = [...new Set(near.map((c) => c.name))].slice(0, 3);
  if (!names.length) return `Couldn’t find “${typed}”. Try the company’s full name or its ticker.`;
  return `Couldn’t find “${typed}”. Did you mean ${new Intl.ListFormat("en", { type: "disjunction" }).format(names)}?`;
}

// GET: the signed-in member's tracked names. POST: track one more (RLS-scoped).
export async function GET() {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;

  const { data, error } = await auth.sb.from("watchlist").select(WATCH_COLUMNS).order("created_at", { ascending: true }).limit(500);
  if (error) return fail(500, "Couldn't load your watchlist. Try again.", { code: "db_error" });
  return NextResponse.json({ items: await nameRows(auth.sb, data ?? []) });
}

export async function POST(req: Request) {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;
  const { sb, user } = auth;

  const body = await readJson<{ symbol?: unknown; asset_class?: unknown }>(req);
  if (!body) return fail(400, "Bad request", { code: "bad_request" });
  const typed = str(body.symbol, 40);
  if (!typed) return fail(400, "Enter a company or a ticker.", { code: "bad_request" });
  const asset_class = mapClass(typeof body.asset_class === "string" ? body.asset_class : "");

  // "Nike" is NKE. Saved as typed it could never be priced, so it is looked up
  // first; if the lookup can't be reached the typed text is kept, and the next
  // load puts it right (./names).
  const { listing, missing, near } = await raceAbort<Found>((signal) => findListing(typed, asset_class, signal), 5000, { listing: null, missing: false });
  if (!listing && missing && asset_class === "Equity / Stock") {
    return fail(422, notListed(typed, near), { code: "not_listed" });
  }
  const symbol = (listing?.symbol ?? typed).toUpperCase();

  const capped = await overCap(sb, user, "watchlist", "watchlistMax");
  if (capped) {
    // At the cap, re-adding a name that is already tracked is a no-op, not an
    // upsell — answer it the way the client already treats duplicates.
    const { data: existing } = await sb.from("watchlist").select("id").eq("symbol", symbol).maybeSingle();
    if (existing) return fail(409, "Already tracked", { code: "duplicate", duplicate: true });
    return capped;
  }

  // Insert and let the (user_id, symbol) unique index decide duplicates: a
  // check-then-insert races when the same name is tapped twice in quick
  // succession (a double tap, or Follow from two screens).
  const { data, error } = await recordWriter(sb)
    .from("watchlist")
    .insert({ user_id: user.id, symbol, asset_class, status: "pending" })
    .select(WATCH_COLUMNS)
    .single();
  if (isDuplicate(error)) return fail(409, "Already tracked", { code: "duplicate", duplicate: true });
  if (error) return fail(500, "Couldn't add that. Try again.", { code: "db_error" });
  return NextResponse.json({ item: { ...data, name: listing?.name || null } });
}
