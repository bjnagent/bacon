// What to call an instrument in front of a person.
//
// Symbols are how the data provider files things. "NVDA" is also how people say
// it; "HG=F", "^GSPC" and "BTC-USD" are not, so those are shown by name. The
// symbol stays the key everywhere else (links, tracking, pricing).

import { resolveInstrument, withoutRemarks } from "./instruments";

/** "NVDA" stays NVDA; "HG=F" is Copper, "BTC-USD" is Bitcoin; "BA.L (LSE)" is BA.L. For sentences and buttons. */
export function shortName(symbol: string | null | undefined, cls?: string | null): string {
  const s = (symbol ?? "").trim();
  if (!s) return "";
  const r = resolveInstrument(s, null, cls);
  return !r ? s : r.kind !== "equity" && r.kind !== "etf" ? r.label : withoutRemarks(s);
}

/**
 * A heading and the small tag under it for a followed name. The company's own
 * name leads when it is known ("Nike", tag "NKE"); a symbol alone leads as
 * itself, with no tag repeating it.
 */
export function nameOf(symbol: string, cls?: string | null, name?: string | null): { title: string; tag: string } {
  const title = name?.trim() || shortName(symbol, cls);
  return { title, tag: tickerTag(symbol, title) };
}

/**
 * The small tag beside a name: "FRO", "USD/JPY", "BTC". Empty for provider codes
 * nobody types, and when it would only repeat the name.
 */
export function tickerTag(symbol: string | null | undefined, name?: string | null): string {
  const s = (symbol ?? "").trim();
  if (!s || s === "—" || s === "-" || /[=^]/.test(s)) return "";
  const tag = s.replace(/-USD$/i, "");
  return name && tag.toLowerCase() === name.trim().toLowerCase() ? "" : tag;
}
