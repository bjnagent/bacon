// THE instrument resolver: from what someone wrote to the one thing it is
// priced on. Pure and client-safe — no network, no server imports.
//
// Grading used to run the desk's own words through a regex that takes the first
// ticker-shaped fragment. "USD/JPY" became USD, a leveraged semiconductor ETF,
// so yen calls were graded at −49%. "HG=F" became HG (Hamilton Insurance), "CL"
// became Colgate, "BTC" a $26 trust, and "CIFR / HUT" whichever name came first.
// Every one of those is worse than an error, because it resolves.
//
// So the contract here is strict: a result means the text names exactly ONE
// tradeable instrument, and says which. Anything else — a basket, a sentence, a
// dash — is null, and null is never priced and never graded.
//
// Direction is part of the contract too. A bullish call means the PRICED series
// rises: "USD/JPY" is the pair (dollar up, yen down), while a bare "JPY" or
// "Japanese yen" is the yen itself, priced in dollars, so buying it and buying
// USD/JPY stay opposite calls.

import type { InstrumentKind } from "./marketTypes";

export interface ResolvedInstrument {
  /** The provider symbol, Yahoo-style: "HG=F", "JPY=X", "BTC-USD", "^GSPC", "BRK-B". */
  priced: string;
  /** What to call it. For a listed name that is its symbol; the name isn't known here. */
  label: string;
  kind: InstrumentKind;
  /** "$" only when the price is in dollars. Foreign listings, FX and index points carry none. */
  unit: "$" | "%" | "";
  decimals: number;
}

// ---------------------------------------------------------------- exchanges

/**
 * Exchange suffixes outside the US. Matched as a list rather than by shape,
 * because shape cannot tell BRK.B (a US share class) from AZN.L (London).
 */
export const NON_US_SUFFIX = new Set([
  "L", "T", "HK", "SS", "SZ", "TO", "V", "AX", "NS", "BO", "SI", "TW", "TWO", "KS", "KQ",
  "DE", "F", "PA", "MI", "SW", "AS", "BR", "LS", "MC", "VI", "ST", "OL", "CO",
  "HE", "IR", "NZ", "JK", "KL", "BK", "TA", "SA", "MX", "BA", "SN", "IS", "AT", "WA", "JO",
]);

/** "TSE: 7203" → 7203.T. US venues carry no suffix. */
const VENUE_SUFFIX: Record<string, string> = {
  NASDAQ: "", NYSE: "", NYSEARCA: "", NYSEAMERICAN: "", AMEX: "", ARCA: "", BATS: "", CBOE: "", OTC: "", OTCMKTS: "", OTCQX: "", OTCQB: "",
  TSE: ".T", TYO: ".T", HKEX: ".HK", HKG: ".HK", SEHK: ".HK", LSE: ".L", LON: ".L", ASX: ".AX", TSX: ".TO", TSXV: ".V",
  KRX: ".KS", SGX: ".SI", TWSE: ".TW", NSE: ".NS", BSE: ".BO", XETRA: ".DE", ETR: ".DE", EPA: ".PA", AMS: ".AS", SSE: ".SS", SZSE: ".SZ",
};

/**
 * The same, said in a note: "ESI (TSX)" is a Canadian driller, and ESI in New
 * York is a chemicals company. Exchanges and their cities only, never countries:
 * "TSM (Taiwan)" is the New York listing of a Taiwanese company.
 */
const NOTED_VENUE: [RegExp, string][] = [
  [/\b(XETRA|FRANKFURT|ETR)\b/, "DE"], [/\b(LSE|LONDON)\b/, "L"], [/\b(TSX|TORONTO)\b/, "TO"], [/\bTSXV\b/, "V"], [/\bASX\b/, "AX"],
  [/\b(SIX|ZURICH)\b/, "SW"], [/\b(TSE|TYO|TOKYO)\b/, "T"], [/\b(HKEX|SEHK|HONG KONG)\b/, "HK"], [/\bPARIS\b/, "PA"], [/\bAMSTERDAM\b/, "AS"],
  [/\bBRUSSELS\b/, "BR"], [/\bLISBON\b/, "LS"], [/\b(MILAN|BORSA ITALIANA)\b/, "MI"], [/\bMADRID\b/, "MC"], [/\bOSLO\b/, "OL"], [/\bSTOCKHOLM\b/, "ST"],
  [/\bCOPENHAGEN\b/, "CO"], [/\bHELSINKI\b/, "HE"], [/\bVIENNA\b/, "VI"], [/\bNSE\b/, "NS"], [/\bBSE\b/, "BO"], [/\bSGX\b/, "SI"], [/\bKRX\b/, "KS"],
  [/\bTWSE\b/, "TW"], [/\b(JSE|JOHANNESBURG)\b/, "JO"],
];
const US_VENUE = /\b(ADRS?|ADS|OTC\w*|NYSE\w*|NASDAQ|AMEX|U\.?S\.?)\b/;

/** The one foreign exchange a note names: its suffix, "" for none, null when it says foreign but not where. */
function notedVenue(notes: string[]): string | null {
  const said = notes.join(" ").toUpperCase();
  if (US_VENUE.test(said)) return "";
  const at = [...new Set(NOTED_VENUE.filter(([re]) => re.test(said)).map(([, suffix]) => suffix))];
  return at.length === 1 ? at[0] : at.length > 1 || /\bEURONEXT\b/.test(said) ? null : "";
}

// ---------------------------------------------------------------- the tables

const future = (priced: string, label: string, decimals: number, unit: "$" | "" = "$", kind: InstrumentKind = "commodity"): ResolvedInstrument =>
  ({ priced, label, kind, unit, decimals });

/** Futures by root. Grains and softs quote in cents, so they carry no "$". */
const FUTURES: Record<string, ResolvedInstrument> = {
  CL: future("CL=F", "WTI crude", 2),
  BZ: future("BZ=F", "Brent crude", 2),
  NG: future("NG=F", "Natural gas", 2),
  RB: future("RB=F", "Gasoline", 2),
  HO: future("HO=F", "Heating oil", 2),
  HG: future("HG=F", "Copper", 2),
  GC: future("GC=F", "Gold", 0),
  SI: future("SI=F", "Silver", 2),
  PL: future("PL=F", "Platinum", 0),
  PA: future("PA=F", "Palladium", 0),
  ALI: future("ALI=F", "Aluminum", 0),
  ZC: future("ZC=F", "Corn", 2, ""),
  ZW: future("ZW=F", "Wheat", 2, ""),
  ZS: future("ZS=F", "Soybeans", 2, ""),
  KC: future("KC=F", "Coffee", 2, ""),
  SB: future("SB=F", "Sugar", 2, ""),
  CT: future("CT=F", "Cotton", 2, ""),
  CC: future("CC=F", "Cocoa", 0),
  ES: future("ES=F", "S&P 500 futures", 2, "", "index"),
  NQ: future("NQ=F", "Nasdaq 100 futures", 2, "", "index"),
  YM: future("YM=F", "Dow futures", 0, "", "index"),
  RTY: future("RTY=F", "Russell 2000 futures", 2, "", "index"),
  DX: future("DX=F", "Dollar index", 2, "", "index"),
  ZB: future("ZB=F", "30-year Treasury futures", 2, "", "commodity"),
  ZN: future("ZN=F", "10-year Treasury futures", 2, "", "commodity"),
};

/**
 * Futures roots that are ALSO US-listed companies the desk writes about both
 * ways: CL is Colgate and crude, NG is NovaGold and gas, HG is Hamilton
 * Insurance and copper. The text alone cannot say which.
 */
const TWO_WAY_ROOTS = new Set(["CL", "NG", "HG", "SI", "BZ", "RB", "HO", "PA"]);

const index = (priced: string, label: string): ResolvedInstrument => ({ priced, label, kind: "index", unit: "", decimals: 2 });
const rate = (priced: string, label: string): ResolvedInstrument => ({ priced, label, kind: "rate", unit: "%", decimals: 2 });

const INDICES: Record<string, ResolvedInstrument> = {
  "^GSPC": index("^GSPC", "S&P 500"),
  "^NDX": index("^NDX", "Nasdaq 100"),
  "^IXIC": index("^IXIC", "Nasdaq Composite"),
  "^DJI": index("^DJI", "Dow Jones"),
  "^RUT": index("^RUT", "Russell 2000"),
  "^VIX": index("^VIX", "VIX"),
  "^SOX": index("^SOX", "Semiconductor index"),
  "^N225": index("^N225", "Nikkei 225"),
  "^HSI": index("^HSI", "Hang Seng"),
  "^FTSE": index("^FTSE", "FTSE 100"),
  "^GDAXI": index("^GDAXI", "DAX"),
  "^STOXX50E": index("^STOXX50E", "Euro Stoxx 50"),
  "^KS11": index("^KS11", "KOSPI"),
  "^TNX": rate("^TNX", "10-year Treasury yield"),
  "^TYX": rate("^TYX", "30-year Treasury yield"),
  "^FVX": rate("^FVX", "5-year Treasury yield"),
  "^IRX": rate("^IRX", "3-month Treasury yield"),
};

/** Currencies we read as a leg of a pair. */
const FIAT = new Set(["USD", "EUR", "JPY", "GBP", "AUD", "NZD", "CAD", "CHF", "SGD", "HKD", "CNY", "CNH", "SEK", "NOK", "DKK", "MXN", "INR", "KRW", "TWD", "THB", "IDR", "MYR", "PHP", "ZAR", "BRL", "TRY", "PLN", "HUF", "CZK", "ILS"]);
const FIAT_NAME: Record<string, string> = {
  USD: "Dollar", EUR: "Euro", JPY: "Yen", GBP: "Pound", AUD: "Aussie dollar", NZD: "Kiwi dollar", CAD: "Canadian dollar",
  CHF: "Swiss franc", SGD: "Singapore dollar", HKD: "Hong Kong dollar", CNY: "Yuan", CNH: "Offshore yuan", SEK: "Swedish krona",
  NOK: "Norwegian krone", DKK: "Danish krone", MXN: "Mexican peso", INR: "Rupee", KRW: "Won", TWD: "Taiwan dollar", ZAR: "Rand", BRL: "Real", TRY: "Lira",
};
/** Codes that aren't also a ticker someone would mean (NOK is Nokia, so it needs the class). */
const BARE_FIAT = new Set(["EUR", "GBP", "JPY", "AUD", "NZD", "CHF", "CAD"]);

const CRYPTO: Record<string, string> = {
  BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana", XRP: "XRP", ADA: "Cardano", DOGE: "Dogecoin", AVAX: "Avalanche", DOT: "Polkadot",
  LINK: "Chainlink", LTC: "Litecoin", BCH: "Bitcoin Cash", MATIC: "Polygon", ATOM: "Cosmos", UNI: "Uniswap", XLM: "Stellar", SHIB: "Shiba Inu",
  TRX: "Tron", TON: "Toncoin", NEAR: "Near", APT: "Aptos", ARB: "Arbitrum", OP: "Optimism", SUI: "Sui", BNB: "BNB", HYPE: "Hyperliquid",
  TAO: "Bittensor", AAVE: "Aave", FIL: "Filecoin", ICP: "Internet Computer", RNDR: "Render", INJ: "Injective", ZEC: "Zcash", HBAR: "Hedera", PEPE: "Pepe", WIF: "dogwifhat",
};
/** Written bare, these mean the coin whatever class came with them. The rest need "Crypto" (LINK, NEAR and APT are listed companies). */
const BARE_CRYPTO = new Set(["BTC", "ETH", "XRP", "DOGE", "XBT"]);
/** Listed vehicles the desk files under "Crypto". They trade as shares, not as coins. */
const CRYPTO_SHARES = new Set(["IBIT", "FBTC", "ARKB", "BITB", "HODL", "BTCO", "GBTC", "BITO", "ETHA", "ETHE", "FETH", "MSTR", "COIN", "MARA", "RIOT", "CLSK", "HUT", "CIFR", "BITF", "WULF", "IREN", "CORZ", "HOOD", "BMNR", "SBET", "CRCL", "GLXY", "BTDR", "BLOK", "APLD", "STRC"]);

const ETFS = new Set([
  "SPY", "QQQ", "IWM", "DIA", "VTI", "VOO", "IVV", "RSP", "VT", "VEA", "VWO", "EEM", "EFA", "IEMG", "TLT", "IEF", "SHY", "TIP", "BND", "AGG", "HYG", "LQD", "JNK", "EMB",
  "GLD", "IAU", "SLV", "PPLT", "PALL", "USO", "BNO", "UNG", "CPER", "DBC", "DBA", "PDBC", "GDX", "GDXJ", "SIL", "SILJ", "COPX", "URA", "URNM", "NLR", "REMX", "LIT", "TAN", "ICLN",
  "SMH", "SOXX", "SOXL", "SOXS", "IGV", "XLE", "XLF", "XLK", "XLV", "XLI", "XLU", "XLP", "XLY", "XLB", "XLRE", "XLC", "XOP", "OIH", "XBI", "IBB", "KRE", "KBE", "ITB", "XHB", "ITA", "XAR", "XME", "PAVE", "BDRY",
  "ARKK", "IBIT", "FBTC", "ARKB", "BITB", "GBTC", "BITO", "ETHA", "ETHE", "FXI", "KWEB", "MCHI", "EWJ", "DXJ", "EWS", "EWA", "EWZ", "EWY", "EWT", "EWG", "EWU", "INDA", "FXE", "FXB", "FXY", "UUP", "VXX", "UVXY", "TQQQ", "SQQQ", "SH", "SCHD", "MTUM", "QUAL", "VLUE", "USMV",
]);

/**
 * Plain words and phrases that name one instrument. Matched against the WHOLE
 * field (after tidying), never as a substring: "Copper" is copper, "Copper
 * producers" is a group of companies.
 */
const NAMED: Record<string, () => ResolvedInstrument> = {};
const name = (ins: () => ResolvedInstrument, ...words: string[]) => { for (const w of words) NAMED[w] = ins; };
const fut = (root: string) => () => FUTURES[root];
name(fut("CL"), "WTI", "WTI CRUDE", "WTI CRUDE OIL", "CRUDE", "CRUDE OIL", "OIL", "US CRUDE", "WEST TEXAS INTERMEDIATE");
name(fut("BZ"), "BRENT", "BRENT CRUDE", "BRENT CRUDE OIL", "BRENT OIL");
name(fut("NG"), "NATGAS", "NAT GAS", "NATURAL GAS", "US NATURAL GAS", "HENRY HUB", "HENRY HUB NAT GAS", "HENRY HUB NATURAL GAS");
name(fut("RB"), "GASOLINE", "RBOB", "RBOB GASOLINE");
name(fut("HO"), "HEATING OIL");
name(fut("HG"), "COPPER", "COMEX COPPER", "LME COPPER");
name(fut("GC"), "GOLD", "GC", "XAU", "XAUUSD", "XAU/USD", "GOLD BULLION", "COMEX GOLD");
name(fut("SI"), "SILVER", "XAG", "XAGUSD", "XAG/USD");
name(fut("PL"), "PLATINUM", "XPT", "XPTUSD", "XPT/USD");
name(fut("PA"), "PALLADIUM", "XPD", "XPDUSD", "XPD/USD");
name(fut("ALI"), "ALUMINUM", "ALUMINIUM");
name(fut("ZC"), "CORN");
name(fut("ZW"), "WHEAT");
name(fut("ZS"), "SOYBEANS", "SOYBEAN");
name(fut("KC"), "COFFEE", "ARABICA COFFEE", "ARABICA");
name(fut("SB"), "SUGAR");
name(fut("CT"), "COTTON");
name(fut("CC"), "COCOA");
name(fut("DX"), "DXY", "USDX", "DOLLAR INDEX", "US DOLLAR INDEX");
const ind = (sym: string) => () => INDICES[sym];
name(ind("^GSPC"), "SPX", "GSPC", "S&P 500", "S&P500", "SP500", "S&P");
name(ind("^NDX"), "NDX", "NASDAQ 100", "NASDAQ-100");
name(ind("^IXIC"), "IXIC", "NASDAQ COMPOSITE");
name(ind("^DJI"), "DJI", "DJIA", "DOW JONES", "DOW JONES INDUSTRIAL AVERAGE");
name(ind("^RUT"), "RUT", "RUSSELL 2000");
name(ind("^VIX"), "VIX");
name(ind("^SOX"), "SOX");
name(ind("^N225"), "N225", "NIKKEI", "NIKKEI 225");
name(ind("^HSI"), "HSI", "HANG SENG");
name(ind("^KS11"), "KOSPI");
name(ind("^TNX"), "TNX", "US10Y", "10Y", "UST10Y", "10Y UST", "10-YEAR", "10Y TREASURY", "US 10Y", "10-YEAR TREASURY YIELD", "10-YEAR YIELD");
name(ind("^TYX"), "TYX", "US30Y", "30Y", "30-YEAR TREASURY YIELD");
name(ind("^FVX"), "FVX", "US5Y", "5Y", "5-YEAR TREASURY YIELD");
name(() => fx("USD", "JPY"), "DOLLAR/YEN", "DOLLAR-YEN", "DOLLAR YEN");
name(() => fx("EUR", "USD"), "EURO/DOLLAR", "EURO-DOLLAR", "EURO", "EURO VS DOLLAR");
name(() => fx("GBP", "USD"), "CABLE", "STERLING", "POUND/DOLLAR", "POUND STERLING", "BRITISH POUND");
name(() => fx("JPY", "USD"), "YEN", "JAPANESE YEN");
name(() => fx("USD", "CNY"), "DOLLAR/YUAN", "DOLLAR-YUAN");
name(() => crypto("BTC", "USD"), "BITCOIN", "XBT", "BITCOIN SPOT");
name(() => crypto("ETH", "USD"), "ETHEREUM", "ETHER");
name(() => crypto("SOL", "USD"), "SOLANA");

/** Named words that are also a listed ticker: Gold.com (GOLD) and W&T Offshore (WTI). An equity class picks the company. */
const NAMED_ALSO_LISTED = new Set(["GOLD", "WTI", "SOL"]);

/** Ticker-shaped words that are not tickers. */
const NOT_TICKERS = new Set([
  "ETF", "ETFS", "ADR", "ADRS", "ADS", "OTC", "FX", "NONE", "TBD", "N/A", "MULTI", "MIXED", "PAIR", "PAIRS", "SHORT", "BONDS", "BOND", "RATES", "STOCK", "INDEX", "MACRO",
  "SELL", "BUY", "HOLD", "WATCH", "TRIM", "AVOID", "WAIT", "AND", "OR", "VS", "THE", "NAMES", "PEERS", "INC", "CORP", "LTD", "PLC", "USD",
]);

// ---------------------------------------------------------------- builders

function fx(base: string, quote: string): ResolvedInstrument {
  // Yahoo drops the dollar when it leads: USD/JPY is "JPY=X", EUR/USD "EURUSD=X".
  const priced = base === "USD" ? `${quote}=X` : `${base}${quote}=X`;
  const label = `${FIAT_NAME[base] ?? base}/${(FIAT_NAME[quote] ?? quote).toLowerCase()}`;
  // JPY, KRW and INR quote in tens to thousands; 4 decimals there is noise.
  // A small currency quoted in dollars (0.0064) needs more, not fewer.
  const big = /^(JPY|KRW|INR|TWD|THB|IDR|PHP|HUF)$/;
  const decimals = big.test(quote) ? 2 : big.test(base) ? 6 : 4;
  return { priced, label, kind: "fx", unit: "", decimals };
}

function crypto(base: string, quote: string): ResolvedInstrument {
  // USDT and USDC track the dollar; the dollar pair is the one with full history.
  const q = quote === "USDT" || quote === "USDC" ? "USD" : quote;
  const b = base === "XBT" ? "BTC" : base;
  const decimals = b === "BTC" ? 0 : /^(XRP|DOGE|ADA|XLM|TRX|HBAR|ARB|OP)$/.test(b) ? 4 : /^(SHIB|PEPE)$/.test(b) ? 8 : 2;
  return { priced: `${b}-${q}`, label: q === "USD" ? CRYPTO[b] ?? b : `${CRYPTO[b] ?? b} in ${q}`, kind: "crypto", unit: q === "USD" ? "$" : "", decimals };
}

function listed(symbol: string, isFund: boolean): ResolvedInstrument {
  const dot = symbol.lastIndexOf(".");
  const suffix = dot > 0 ? symbol.slice(dot + 1) : "";
  if (NON_US_SUFFIX.has(suffix)) {
    let root = symbol.slice(0, dot);
    // Hong Kong codes are four digits; "700.HK" and "0700.HK" are one stock.
    if (suffix === "HK" && /^\d{1,3}$/.test(root)) root = root.padStart(4, "0");
    return { priced: `${root}.${suffix}`, label: `${root}.${suffix}`, kind: isFund ? "etf" : "equity", unit: "", decimals: 2 };
  }
  // A US share class: written BRK.B, priced BRK-B.
  const priced = symbol.replace(".", "-");
  return { priced, label: symbol.replace("-", "."), kind: isFund || ETFS.has(priced) ? "etf" : "equity", unit: "$", decimals: 2 };
}

// ---------------------------------------------------------------- reading the text

interface Hint { equity: boolean; fund: boolean; commodity: boolean; fx: boolean; crypto: boolean }
function readClass(cls: string | null | undefined): Hint {
  const c = (cls ?? "").toLowerCase();
  return {
    equity: /equit|stock|share/.test(c),
    fund: /\betfs?\b|fund/.test(c),
    commodity: /commod|futures|metal|energy/.test(c),
    fx: /\bfx\b|curren|forex/.test(c),
    crypto: /crypto|coin/.test(c),
  };
}

const DASHES = /^[\s\-–—.]*$/;

/** Upper-cased, single-spaced, without a "futures"/"spot" tail or a leading "$". */
function tidy(s: string): string {
  return s.toUpperCase().replace(/\s+/g, " ").replace(/^\$+/, "").replace(/\s*\/\s*/g, "/")
    .replace(/^(SPOT|FRONT-MONTH|FRONT MONTH)\s+/, "")
    .replace(/\s+(FUTURES?|SPOT|PRICES?|CONTRACTS?|FRONT[- ]MONTH|LONGS?|LONG POSITIONS?|EXPOSURE)$/, "")
    .trim();
}

const named = (s: string): ResolvedInstrument | null => {
  const t = tidy(s);
  return Object.prototype.hasOwnProperty.call(NAMED, t) ? NAMED[t]() : null;
};

/** The whole field is one pair, future or index in some notation. */
function structured(s: string): ResolvedInstrument | null {
  const t = tidy(s);
  if (/^\^[A-Z0-9]{1,10}$/.test(t)) return INDICES[t] ?? index(t, t.slice(1));
  let m = t.match(/^([A-Z0-9]{1,4})=F$/);
  if (m) return FUTURES[m[1]] ?? future(`${m[1]}=F`, `${m[1]} futures`, 2);
  m = t.match(/^\/([A-Z]{2,3})$/);                                 // "/CL", the way futures platforms write it
  if (m) return FUTURES[m[1]] ?? null;
  m = t.match(/^([A-Z]{3})([A-Z]{3})?=X$/);
  if (m) {
    const [base, quote] = m[2] ? [m[1], m[2]] : ["USD", m[1]];
    return FIAT.has(base) && FIAT.has(quote) && base !== quote ? fx(base, quote) : null;
  }
  m = t.match(/^([A-Z]{2,5})[/-]([A-Z]{3,4})$/) ?? t.match(/^([A-Z]{3,4})(USDT|USDC|[A-Z]{3})$/);
  if (m) {
    const [, base, quote] = m;
    if (FIAT.has(base) && FIAT.has(quote) && base !== quote) return fx(base, quote);
    const coin = base in CRYPTO || base === "XBT";
    if (coin && /^(USD|USDT|USDC|EUR|GBP)$/.test(quote)) return crypto(base, quote);
    // An explicit BASE-USD pair is a coin even when we have never heard of it.
    if (/^[A-Z]{2,10}-(USD|USDT|USDC)$/.test(t) && !FIAT.has(base)) return crypto(base, quote);
  }
  return null;
}

const TICKER = /^[A-Z]{1,5}$/;
const SHARE_CLASS = /^[A-Z]{1,5}[.-][A-Z]$/;
const SUFFIXED = /^[A-Z0-9]{1,10}\.([A-Z]{1,3})$/;

/** Is this a futures root here, or the company with the same letters? */
function asFuture(root: string, hint: Hint, evidence: (string | null | undefined)[]): ResolvedInstrument | null {
  const f = FUTURES[root];
  if (!f) return null;
  // The clearest evidence is someone naming the thing: "CL (WTI)", name "Copper".
  const says = evidence.some((e) => {
    const n = e ? named(e) : null;
    return n?.priced === f.priced;
  });
  if (says) return f;
  if (hint.commodity && !hint.equity && !hint.fund) return f;
  if (hint.commodity) {
    // "Equity / Commodity": the class argues both ways, so the name decides.
    const words = evidence.join(" ").toUpperCase();
    return new RegExp(`\\b${f.label.split(" ")[0].toUpperCase()}\\b`).test(words) ? f : null;
  }
  return null;
}

/** One token, once any prose around it is gone. */
function single(tok: string, strict: boolean, notes: string[], nameText: string | null | undefined, hint: Hint): ResolvedInstrument | null {
  const written = tok.trim().replace(/^\$+/, "");
  if (!written || DASHES.test(written)) return null;
  const up = tidy(written);

  const whole = structured(written);
  if (whole) return whole;

  const isListed = hint.equity && !hint.commodity && !hint.crypto && NAMED_ALSO_LISTED.has(up);
  if (!isListed) {
    const n = named(written);
    if (n) return n;
  }

  // Everything past here must LOOK like a symbol. In a field with other words
  // in it, that means capitals: "GLD (ETF) / miners" names one ticker, not two.
  // On its own, "googl" is a symbol but "Basket" and "Nike" are words.
  const shouty = written === written.toUpperCase();
  const quiet = written === written.toLowerCase();
  if (!shouty && (strict || !quiet)) return null;

  const venue = up.match(/^([A-Z]{3,12})\s*:\s*([A-Z0-9.]{1,10})$/);
  if (venue && venue[1] in VENUE_SUFFIX) {
    const suffix = VENUE_SUFFIX[venue[1]];
    return suffix ? listed(venue[2] + suffix, hint.fund) : single(venue[2], strict, notes, nameText, { ...hint, equity: true, commodity: false });
  }

  // "USD" alone is the ETF only when someone says so; it is far more often half a pair.
  if (up === "USD") return hint.fund ? listed(up, true) : null;
  if (NOT_TICKERS.has(up)) return null;

  const root = asFuture(up, hint, [...notes, nameText]);
  if (root) return root;

  const company = hint.equity || hint.fund;
  const trust = /grayscale|mini trust/i.test([nameText, ...notes].join(" "));
  if ((BARE_CRYPTO.has(up) && !trust) || (hint.crypto && !company && up in CRYPTO)) return crypto(up, "USD");
  if (hint.crypto && !company && TICKER.test(up) && !CRYPTO_SHARES.has(up)) return null;   // an unknown coin must not price as a stock

  if (FIAT.has(up) && (hint.fx || (BARE_FIAT.has(up) && !company))) return fx(up, "USD");

  const suffixed = up.match(SUFFIXED);
  if (suffixed && NON_US_SUFFIX.has(suffixed[1])) return listed(up, hint.fund);
  if (SHARE_CLASS.test(up) || TICKER.test(up)) return listed(up, hint.fund);
  return null;
}

/** Drop the commentary: everything after a spaced dash ("GLD — desk's gold theme"). */
const beforeDash = (s: string) => s.split(/\s+[-–—]+\s+|\s*[—–]\s*/)[0];

/** What was named, without the remarks: "XLE (sector ETF proxy; names to be screened)" → "XLE". */
export const withoutRemarks = (s: string): string => beforeDash(s).replace(/\s*\([^)]*\)?/g, " ").replace(/\s+/g, " ").trim() || s.trim();

function readTicker(raw: string, nameText: string | null | undefined, hint: Hint): ResolvedInstrument | null {
  // The whole field first, so pairs ("USD/JPY") aren't mistaken for baskets.
  const direct = structured(raw);
  if (direct) return direct;

  const main = beforeDash(raw);
  const notes = [...main.matchAll(/\(([^)]*)\)?/g)].map((m) => m[1].trim()).filter(Boolean);
  const bare = main.replace(/\([^)]*\)?/g, " ").replace(/\s+/g, " ").trim();
  if (!bare) return null;

  const pair = structured(bare);
  if (pair) return pair;
  // Names with a separator inside them ("S&P 500") must be read before splitting.
  if (/\s|&/.test(bare)) { const phrase = named(bare); if (phrase) return phrase; }

  const parts = bare.split(/\s*[/,;|&+·]\s*|\s+(?:and|or|vs\.?|versus)\s+/i).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 1) {
    const strict = parts[0] !== raw.trim() || /\s/.test(parts[0]);
    const one = single(parts[0], strict && notes.length === 0, notes, nameText, hint);
    // "YAGEO (Taiwan: 2327.TW / OTC ADR access)": the company name happens to be
    // ticker-shaped, and the real listing is the one in the note. Five letters
    // ending in Y or F is how an ADR is spelled, so those are left alone.
    if (one?.kind === "equity" && /^[A-Z]{5}$/.test(one.priced) && !/[YF]$/.test(one.priced)) {
      const listings = [...new Set(notes.join(" ").toUpperCase().match(/\b[A-Z0-9]{1,10}\.[A-Z]{1,3}\b/g) ?? [])]
        .filter((t) => NON_US_SUFFIX.has(t.slice(t.lastIndexOf(".") + 1)));
      if (listings.length === 1) return listed(listings[0], false);
    }
    const code = parts[0].toUpperCase();
    const plain = one ? (one.kind === "equity" || one.kind === "etf") && one.priced === code && !code.includes(".") && !ETFS.has(code) && !/^[A-Z]{4}[YF]$/.test(code) : /^\d{3,6}$/.test(code);
    if (plain) {
      const at = notedVenue(notes);
      if (at === null) return null;
      if (at) return listed(`${code}.${at}`, hint.fund);
    }
    return one;
  }

  const found = new Map<string, ResolvedInstrument>();
  for (const p of parts) {
    const ins = single(p, true, notes, nameText, hint);
    if (ins) found.set(ins.priced, ins);
  }
  if (found.size === 1) return [...found.values()][0];
  // One company written as its ADR and its home listing is still one idea.
  if (found.size === 2 && notes.some((n) => /\b(ADR|ADS)\b/i.test(n))) {
    const [us, home] = [...found.values()].sort((a, b) => Number(a.unit === "") - Number(b.unit === ""));
    if (us.unit === "$" && home.unit === "") return us;
  }
  return null;
}

/** Nothing is written this long, remarks included. What is longer names nothing, and the patterns above slow down sharply on it. */
const MAX_WRITTEN = 200;

/**
 * The one instrument this text names, or null.
 *
 * `ticker` is what was written in the symbol field; `name` and `cls` settle
 * what the letters alone cannot (CL the crude contract vs CL the toothpaste
 * company). Give them whenever they are known.
 *
 * Idempotent: resolving a `priced` symbol returns itself, so it is safe to call
 * at every layer.
 */
export function resolveInstrument(ticker: string | null | undefined, name?: string | null, cls?: string | null): ResolvedInstrument | null {
  const hint = readClass(cls);
  if (String(ticker ?? "").length > MAX_WRITTEN) return null;
  if (String(name ?? "").length > MAX_WRITTEN) name = null;
  const raw = String(ticker ?? "").replace(/[​ ]/g, " ").replace(/\*+/g, "").trim();
  if (raw && !DASHES.test(raw)) return readTicker(raw, name, hint);
  // No symbol. A name counts only when the whole of it names an instrument
  // ("Copper", "Bitcoin (BTC)") — never by picking a word out of a sentence.
  const n = String(name ?? "").replace(/\([^)]*\)?/g, " ").trim();
  return n ? named(n) ?? structured(n) : null;
}

/** The provider symbol for a piece of text, or null. */
export const pricedSymbol = (ticker: string | null | undefined, name?: string | null, cls?: string | null): string | null =>
  resolveInstrument(ticker, name, cls)?.priced ?? null;

/**
 * Do these letters mean different things depending on the asset class? True for
 * "CL", "HG", "NG"… written bare. Callers without a class should go and find
 * one before pricing: the letters alone default to the listed company.
 */
export function needsClass(ticker: string | null | undefined): boolean {
  const raw = String(ticker ?? "").trim().toUpperCase().replace(/^\$+/, "");
  return TWO_WAY_ROOTS.has(raw) || (raw in CRYPTO && !BARE_CRYPTO.has(raw));
}

/**
 * Can a directional call on this be graded by whether the series rose? Not for
 * a yield: "Buy the 10-year" means buy the bond, and its yield FALLS when that
 * works. Grading it on ^TNX would score every such call backwards.
 */
export const isGradeable = (ins: ResolvedInstrument): boolean => ins.kind !== "rate";

/** Is this a provider symbol only Yahoo serves (futures, FX, indices, coins)? */
export const yahooOnly = (priced: string): boolean => /^\^|=[XF]$|-(USD|EUR|GBP)$/.test(priced);
