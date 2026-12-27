import { pricedSymbol } from "@/lib/instruments";

const key = (symbol: string, cls?: string | null) => (pricedSymbol(symbol, null, cls) ?? symbol).trim().toUpperCase();

/**
 * Is this tracked name the same instrument as `symbol`? Compared by what each
 * is priced on, so "HG" tracked as a commodity is the brief's "HG=F", while
 * "HG" the insurer is not.
 */
export function sameInstrument(item: { symbol: string; asset_class?: string | null }, symbol: string, cls?: string | null): boolean {
  const s = symbol.trim().toUpperCase();
  return !!s && (item.symbol.toUpperCase() === s || key(item.symbol, item.asset_class) === key(s, cls));
}

/**
 * The server's list, with what was followed or unfollowed here while it was on
 * its way: the answer describes the moment it was `asked` for, `now` is newer.
 */
export function mergeWatchlist<T extends { id: string; symbol: string; asset_class: string }>(server: T[], now: T[], asked: T[]): T[] {
  const has = (list: T[], id: string) => list.some((w) => w.id === id);
  const kept = server.filter((w) => !has(asked, w.id) || has(now, w.id));
  const added = now.filter((w) => (w.id.startsWith("tmp-")
    ? !kept.some((k) => sameInstrument(k, w.symbol, w.asset_class))
    : !has(kept, w.id) && !has(asked, w.id)));
  return [...kept, ...added];
}
