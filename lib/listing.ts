// What a person typed → the listing they meant, with its name (server-only).
//
// "NIKE" was accepted onto a watchlist as a ticker, and nothing in the app could
// price it, name it or read news for it. The SEC's register answers for US
// companies; ./worldListings adds the rest, because China Mobile and MiniMax are
// listed too, just not in New York.
//
// Outside companies it defers to lib/instruments: copper, bitcoin and dollar/yen
// are already known there and have no listing to look up.

import { FUNDS } from "./companyNames";
import { companyList, isKnownTicker, tickerForName } from "./fundamentals";
import { resolveInstrument } from "./instruments";
import { swallowed } from "./log";
import { candidates } from "./symbols";
import { sameName, searchListings } from "./worldListings";

export interface Listing { symbol: string; name: string }

const bareSymbol = (s: string) => s.trim().toUpperCase();

/** "APPL" is no listing but close to a few; `near` names them, the most traded first. */
export interface Found { listing: Listing | null; missing: boolean; near?: Listing[] }

/**
 * The listing for `raw`, or null. `missing` separates "there is no such thing"
 * from "couldn't check", so a caller only ever turns someone away for the first.
 */
export async function findListing(raw: string, cls?: string | null, signal?: AbortSignal): Promise<Found> {
  const typed = raw.trim();
  if (!typed) return { listing: null, missing: true };
  const ins = resolveInstrument(typed, null, cls);
  if (ins && ins.kind !== "equity" && ins.kind !== "etf") return { listing: { symbol: bareSymbol(typed), name: ins.label }, missing: false };
  // The big funds aren't in the register under their own names; no need to ask around.
  const fund = FUNDS[bareSymbol(typed)];
  if (fund) return { listing: { symbol: bareSymbol(typed), name: fund }, missing: false };

  // A ticker counts out of several words only in brackets, "Nike (NKE)": the
  // first word of "Open Text" is another company's.
  const words = /\s/.test(typed);
  const meant = (c: string) => !words || typed.toUpperCase().includes(`${c})`);

  let checked = false;
  try {
    const list = await companyList(signal);
    checked = list.length > 0;
    const named = (symbol: string) => list.find((c) => c.symbol === symbol)?.name ?? "";
    for (const c of candidates(typed).filter(meant)) {
      const sec = c.replace(/\./g, "-");
      if (await isKnownTicker(c, signal)) return { listing: { symbol: c, name: named(sec) }, missing: false };
    }
    const byName = await tickerForName(typed, signal);
    if (byName) return { listing: { symbol: byName, name: named(byName) }, missing: false };
  } catch (e) { swallowed("listing register", e); }

  const found = await searchListings(typed, signal);
  if (!found) return { listing: null, missing: false };
  const own = found.find((c) => c.symbol === bareSymbol(ins?.priced ?? typed)) ?? sameName(found, typed);
  if (own) return { listing: own, missing: false };
  // Turned away only when both answered: the register knows US names the search doesn't.
  return checked ? { listing: null, missing: true, ...(found.length ? { near: found } : {}) } : { listing: null, missing: false };
}
