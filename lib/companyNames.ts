// What the companies behind a list of tickers are called (server-only).
//
// "NWFL", "FRO" and "EQT" mean nothing to most people, so every list that comes
// back from the API carries the name to show. The names are the SEC register's,
// held in memory, so this costs no request once an instance is warm. When it
// can't be reached the lists still go out, with tickers.

import { companyList } from "./fundamentals";
import { needsClass, resolveInstrument } from "./instruments";
import { raceAbort } from "./raceAbort";

/** The register files funds under their issuer's trust. These are what the big ones hold. */
export const FUNDS: Record<string, string> = {
  SPY: "S&P 500", VOO: "S&P 500", IVV: "S&P 500", QQQ: "Nasdaq 100", DIA: "Dow Jones", IWM: "Small US companies", VTI: "US stock market",
  EEM: "Emerging markets", EFA: "Developed markets", FXI: "Large Chinese companies", EWJ: "Japanese shares",
  GLD: "Gold", IAU: "Gold", SLV: "Silver", USO: "Oil", UNG: "Natural gas", CPER: "Copper",
  GDX: "Gold miners", GDXJ: "Junior gold miners", COPX: "Copper miners", URA: "Uranium miners", URNM: "Uranium miners", LIT: "Lithium and batteries",
  XLE: "Energy stocks", XLF: "Bank stocks", XLK: "Tech stocks", XLU: "Utility stocks", XLV: "Health care stocks", XBI: "Biotech stocks", KRE: "Regional banks",
  SMH: "Chip stocks", SOXX: "Chip stocks", ITA: "Defense stocks", TLT: "Long US Treasuries", IEF: "US Treasuries", HYG: "High-yield bonds",
};

export type Namer = (symbol: string | null | undefined, cls?: string | null) => string | null;

/**
 * Looks names up. Letters that also stand for a commodity or a coin ("HG",
 * "LINK") get none unless the class settles which: a wrong name is worse than a
 * bare ticker.
 */
export async function companyNamer(): Promise<Namer> {
  const list = await raceAbort((signal) => companyList(signal), 2500, []);
  const names = new Map(list.map((c) => [c.symbol, c.name]));
  return (symbol, cls) => {
    const sym = (symbol ?? "").trim().toUpperCase();
    if (!sym || (!cls && needsClass(sym))) return null;
    const kind = resolveInstrument(sym, null, cls)?.kind;
    if (kind !== "equity" && kind !== "etf") return null;
    return FUNDS[sym] ?? names.get(sym.replace(/\./g, "-")) ?? null;
  };
}

/** The name of whatever a filed call was about, from the symbol it was graded on when there is one. */
export const callCompany = (name: Namer, c: { instrument: string; source: string; gradedSymbol?: string | null }): string | null =>
  c.source === "property" ? null : c.gradedSymbol ? name(c.gradedSymbol, "Equity / Stock") : name(c.instrument);
