// A company's name for every followed row, and a ticker for rows saved without
// one. Lists made before names were looked up hold "NIKE" and "CHINA MOBILE",
// which nothing can price; the first load that recognises one rewrites it.

import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveInstrument } from "@/lib/instruments";
import { findListing, type Listing } from "@/lib/listing";
import { raceAbort } from "@/lib/raceAbort";
import { recordWriter } from "@/lib/supabase/records";

interface Row { id: string; symbol: string; asset_class: string }

/** The symbol to save instead, or null when the stored one already means the same listing. */
export function betterSymbol(row: Row, listing: Listing | null): string | null {
  if (!listing || listing.symbol === row.symbol) return null;
  const now = resolveInstrument(row.symbol, null, row.asset_class)?.priced;
  return now && now === resolveInstrument(listing.symbol, null, row.asset_class)?.priced ? null : listing.symbol;
}

export async function nameRows<T extends Row>(sb: SupabaseClient, rows: T[]): Promise<(T & { name: string | null })[]> {
  const plain: (T & { name: string | null })[] = rows.map((r) => ({ ...r, name: null }));
  if (!rows.length) return plain;
  return raceAbort((signal) => Promise.all(rows.map(async (row): Promise<T & { name: string | null }> => {
    const { listing } = await findListing(row.symbol, row.asset_class, signal);
    const symbol = betterSymbol(row, listing);
    if (symbol) {
      // Refused when that listing is already on the list; then the row stays as it was.
      const { error } = await recordWriter(sb).from("watchlist").update({ symbol }).eq("id", row.id);
      if (error) return { ...row, name: listing!.name || null };
    }
    return { ...row, ...(symbol ? { symbol } : {}), name: listing?.name || null };
  })), 3000, plain);
}
