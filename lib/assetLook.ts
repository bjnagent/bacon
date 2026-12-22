// What an asset looks like: the colour and the mark on its tile. Pure and
// client-safe.
//
// Not logos. Those would have to come from somebody else's server (telling it
// what a reader follows) or be copied into the app. A company gets its initial
// on a colour people associate with it when we know one, and otherwise a colour
// picked from its symbol, so it is the same everywhere and every day.

import { resolveInstrument } from "./instruments";

export type TileIcon = "oil" | "gas" | "metal" | "crop" | "crypto" | "index" | "rate" | "fund" | "theme" | "home";
export interface AssetLook { bg: string; icon: TileIcon | null; text: string }

/** Every one of these carries white text at AA or better. */
const HUES = ["#2D62D6", "#6B4FD0", "#0E7886", "#B23672", "#3D5A73", "#A3481C", "#4A57CF", "#8A3BA0", "#1C7560", "#7A5A12"];

const KNOWN: Record<string, string> = {
  AAPL: "#1D1D1F", MSFT: "#0067B8", GOOGL: "#1A66D6", GOOG: "#1A66D6", AMZN: "#232F3E", META: "#0A66DC", NVDA: "#4B7A00", TSLA: "#C81E2B", NFLX: "#C40812",
  AMD: "#1C1C1C", INTC: "#0068B5", AVGO: "#B5122A", TSM: "#B8182A", ASML: "#0F238C", MU: "#1C5FB8", QCOM: "#3253DC", ARM: "#0B6E93", ORCL: "#B83A2C", CRM: "#0B6FA8", ADBE: "#D3150F",
  NKE: "#111111", SBUX: "#00704A", MCD: "#B4181C", KO: "#D40D14", PEP: "#00539B", COST: "#C2163A", WMT: "#0053E2", TGT: "#C20012", HD: "#B8500A", LULU: "#C2142C", DIS: "#11315E",
  LLY: "#C8291C", NVO: "#001965", PFE: "#0A4DCB", JNJ: "#C5120F", MRK: "#00746A", UNH: "#0B3E91", JPM: "#5E3A1E", GS: "#4B6C96", MS: "#0B3C6F", BAC: "#0B2D71", V: "#1A1F71", MA: "#B0370B", PYPL: "#0B3B94",
  BA: "#0B3F94", LMT: "#0B3761", GE: "#2A5BC4", GEV: "#005E60", CAT: "#7A5C00", F: "#0B3A82", GM: "#0B5BB5", UBER: "#111111", ABNB: "#D2314C", SPOT: "#107A3C", SHOP: "#4A7A1E", COIN: "#0B4FE0", HOOD: "#0B7A3E", PLTR: "#1B1B1B",
  XOM: "#C8142B", CVX: "#0B5E9C", SHEL: "#B0381A", BP: "#0B7A34", BABA: "#C2500B", BIDU: "#2932E1", JD: "#C81623", PDD: "#C2271C", TM: "#C8102E", SONY: "#111111",
  "0941.HK": "#0B72B5", "0700.HK": "#0B63C4", "9988.HK": "#C2500B", "1810.HK": "#C2500B", "3690.HK": "#7A5C00", "0005.HK": "#C4101B", "1211.HK": "#B81D24", "0100.HK": "#CF3558",
};

const OIL = new Set(["CL=F", "BZ=F", "RB=F", "HO=F"]);
const CROP = new Set(["ZC=F", "ZW=F", "ZS=F", "KC=F", "SB=F", "CT=F", "CC=F"]);
const METAL: Record<string, string> = { "GC=F": "#8C6400", "SI=F": "#5D6B75", "HG=F": "#A84A1C", "PL=F": "#56677A", "PA=F": "#5B5F86", "ALI=F": "#5D6B75" };
const COIN: Record<string, string> = { "BTC-USD": "#B85A00", "ETH-USD": "#5468D4", "SOL-USD": "#7A3FD6" };
const SIGN: Record<string, string> = { JPY: "¥", CNY: "¥", CNH: "¥", EUR: "€", GBP: "£", KRW: "₩", INR: "₹", ILS: "₪", CHF: "₣" };

const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const hue = (key: string) => HUES[hash(key) % HUES.length];
const initial = (s: string) => (s.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();

/**
 * The look for a symbol, a class and a name; any of them may be missing. With
 * nothing tradeable behind it ("Compliance"), it is a theme, and looks like one.
 */
export function assetLook(symbol: string | null | undefined, cls?: string | null, name?: string | null): AssetLook {
  const sym = (symbol ?? "").trim(), label = (name ?? "").trim() || sym;
  // Homes share their market's colour, so a property and its index read as a pair.
  if (cls === "Property") return { bg: hue(sym || label), icon: "home", text: "" };
  const ins = sym ? resolveInstrument(sym, name, cls) : null;
  if (!ins) return sym ? { bg: hue(sym.toUpperCase()), icon: null, text: initial(label) } : { bg: "#3D4A52", icon: "theme", text: "" };
  const p = ins.priced;
  switch (ins.kind) {
    case "commodity":
      if (OIL.has(p)) return { bg: "#2F3B43", icon: "oil", text: "" };
      if (p === "NG=F") return { bg: "#1F66B8", icon: "gas", text: "" };
      if (CROP.has(p)) return { bg: "#6B6A12", icon: "crop", text: "" };
      return METAL[p] ? { bg: METAL[p], icon: "metal", text: "" } : { bg: "#4F56C0", icon: "rate", text: "" };
    case "crypto": return { bg: COIN[p] ?? hue(p), icon: p === "BTC-USD" ? "crypto" : null, text: initial(ins.label) };
    case "fx": {
      const pair = p.match(/^([A-Z]{3})([A-Z]{3})?=X$/);
      const code = pair ? (pair[2] && pair[1] === "USD" ? pair[2] : pair[1]) : "";
      return { bg: "#17757F", icon: null, text: SIGN[code] ?? "$" };
    }
    case "index": return { bg: "#334A8F", icon: "index", text: "" };
    case "rate": return { bg: "#4F56C0", icon: "rate", text: "" };
    case "etf": return { bg: hue(p), icon: "fund", text: "" };
    default: return { bg: KNOWN[p] ?? hue(p), icon: null, text: initial(name?.trim() || p) };
  }
}
