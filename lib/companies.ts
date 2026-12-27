// Company names ↔ tickers, for search and headings. Pure and client-safe: the
// list itself comes from the SEC's register (lib/fundamentals), which is the
// only place a name is allowed to come from. Nobody should have to know that
// Nike is NKE.

export interface Company { symbol: string; name: string }
export interface LookupResponse { q: string; matches: Company[] }

const SHORT_WORDS = new Set(["the", "of", "and", "new", "for", "in", "on", "at", "to", "by", "a", "an", "big", "sun", "red", "oil", "gas", "air", "sea", "bay", "old", "one", "two", "ten", "eli", "fox", "key", "max", "box", "car", "ice", "inn", "lab", "map", "net", "pet", "sky", "tap", "top", "web", "bio", "med", "pro", "us"]);
const LINKING = new Set(["of", "and", "the", "for", "in", "on", "at", "to", "by"]);
const SPELLED: Record<string, string> = { jpmorgan: "JPMorgan", mcdonalds: "McDonald’s", lowes: "Lowe’s", ebay: "eBay", unitedhealth: "UnitedHealth", mckesson: "McKesson", mccormick: "McCormick", "freeport-mcmoran": "Freeport-McMoRan", us: "US" };
/** What the register appends and nobody says. "Group" and "Holdings" stay: they are part of some names. */
const LEGAL = /[\s,]+(?:&\s*co(?:mpany)?|inc(?:orporated)?|corp(?:oration)?|co|company|ltd|limited|plc|llc|l\.?p|n\.?v|s\.?a|a\.?g|s\.?e)\.?$/i;

function word(w: string, i: number, symbol: string): string {
  const low = w.toLowerCase();
  if (SPELLED[low]) return SPELLED[low];
  if (w !== w.toUpperCase() || !/[A-Z]/.test(w)) return w;          // already written properly, or a number
  if (/[&.]/.test(w)) return w;                                      // AT&T, S&P
  if (i > 0 && LINKING.has(low)) return low;
  if (w.length <= 3 && !SHORT_WORDS.has(low)) return w;              // IBM, KLA, ETF
  if (!/[AEIOUY]/.test(w)) return w;                                 // HSBC, SPDR
  if (w === symbol && /[^AEIOUY]{3}/.test(w)) return w;              // ASML
  return low.replace(/(^|[-'’])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
}

/** "NVIDIA CORP" → "Nvidia"; "AMAZON COM INC" → "Amazon.com". */
export function companyName(title: string, symbol = ""): string {
  let t = String(title).replace(/\s*[/\\][A-Z .]{2,12}[/\\]?\s*$/i, "").replace(/\s+/g, " ").trim();
  for (let next = t.replace(LEGAL, ""); next !== t && next; next = t.replace(LEGAL, "")) t = next;
  t = t.replace(/\s+com$/i, ".com").replace(/[,\s]+$/, "");
  return t.split(" ").map((w, i) => (/\.com$/i.test(w) ? word(w.slice(0, -4), i, symbol) + ".com" : word(w, i, symbol))).join(" ");
}

const plain = (s: string) => s.toLowerCase().replace(/[’'.]/g, "").replace(/[^a-z0-9&]+/g, " ").trim();

/** 0 the ticker itself, 1 the name or its first words, 2 a name that starts so, 3 a later word, 4 a ticker that starts so. */
function rank(c: Company, q: string, sym: string): number {
  if (c.symbol === sym) return 0;
  const n = plain(c.name);
  if (n === q || n.startsWith(`${q} `)) return 1;
  if (n.startsWith(q)) return 2;
  if (q.length >= 3 && n.includes(` ${q}`)) return 3;
  return sym.length >= 2 && c.symbol.startsWith(sym) ? 4 : 9;
}

/** Best first. The register lists the largest companies first, so ties go to the one people mean. */
export function matchCompanies(list: Company[], raw: string, limit = 6): Company[] {
  const q = plain(raw), sym = raw.trim().toUpperCase().replace(/\./g, "-");
  if (!q) return [];
  const best: Company[][] = [[], [], [], [], []];
  const seen = new Set<string>();
  for (const c of list) {
    const r = rank(c, q, sym);
    if (r > 4 || (r > 0 && best[r].length >= limit)) continue;
    // One row per company: the register lists each share class under one name.
    const key = plain(c.name);
    if (r > 0 && seen.has(key)) continue;
    seen.add(key);
    best[r].push(c);
  }
  const top = best[0][0] && plain(best[0][0].name);
  return best.flatMap((g, r) => (r > 0 && top ? g.filter((c) => plain(c.name) !== top) : g)).slice(0, limit);
}

/**
 * Should these names come before the typed text read as a ticker? Yes when a
 * whole word matches ("nike") or it is long for a ticker ("micro"), so Enter
 * opens the company; no for "tan", which is a fund as well as Tango. A listed
 * ticker always wins, however long.
 */
export function namesLead(matches: Company[], raw: string): boolean {
  const q = plain(raw), sym = raw.trim().toUpperCase().replace(/\./g, "-");
  if (!q || !matches.length || matches[0].symbol === sym) return false;
  return rank(matches[0], q, sym) === 1 || (q.length >= 5 && rank(matches[0], q, sym) === 2);
}
