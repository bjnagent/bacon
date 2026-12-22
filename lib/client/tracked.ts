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
