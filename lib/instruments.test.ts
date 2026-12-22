import { describe, it, expect } from "vitest";
import { resolveInstrument, needsClass, isGradeable, yahooOnly } from "./instruments";

// Every string here is one the desk has actually written, or one keystroke from
// it. The right column is what it must be priced on; null means "not one
// instrument", which is never priced and never graded.
type Row = [ticker: string | null, name: string | null, cls: string | null, priced: string | null];

const run = (rows: Row[]) => {
  for (const [t, n, c, want] of rows) {
    expect(resolveInstrument(t, n, c)?.priced ?? null, `${t} | ${n} | ${c}`).toBe(want);
  }
};

describe("resolveInstrument — currencies", () => {
  it("prices a pair as the pair, never as its first three letters", () => {
    run([
      ["USD/JPY", null, null, "JPY=X"],          // was graded as USD, a leveraged semis ETF
      ["USDJPY", null, null, "JPY=X"],
      ["JPY=X", null, null, "JPY=X"],
      ["USDJPY=X", null, null, "JPY=X"],
      ["usd / jpy", null, "FX", "JPY=X"],
      ["USD-JPY", null, null, "JPY=X"],
      ["USD/JPY (dollar-yen)", null, "FX", "JPY=X"],
      ["EUR/USD", null, null, "EURUSD=X"],
      ["EURUSD", null, null, "EURUSD=X"],
      ["EURUSD=X", null, null, "EURUSD=X"],
      ["GBP/USD", null, null, "GBPUSD=X"],
      ["AUDUSD", null, null, "AUDUSD=X"],
      ["USD/CAD", null, null, "CAD=X"],
      ["USDCHF", null, null, "CHF=X"],
      ["NZDUSD", null, null, "NZDUSD=X"],
      ["EURJPY", null, null, "EURJPY=X"],
      ["USD/CNH", null, "FX", "CNH=X"],
      [null, "Dollar/yen", "FX", "JPY=X"],
    ]);
  });

  it("keeps 'buy the yen' and 'buy USD/JPY' opposite calls", () => {
    // Buying USD/JPY wins when the pair rises; buying the yen wins when it falls.
    // Pricing both on JPY=X would grade one of them backwards.
    expect(resolveInstrument("JPY", null, "FX")?.priced).toBe("JPYUSD=X");
    expect(resolveInstrument(null, "Japanese yen", "FX")?.priced).toBe("JPYUSD=X");
  });

  it("does not read a lone USD as the ETF unless it is filed as one", () => {
    run([["USD", null, "FX", null], ["USD", null, null, null], ["USD", null, "ETF", "USD"]]);
  });

  it("carries FX without a currency sign and at a readable precision", () => {
    expect(resolveInstrument("USD/JPY")).toMatchObject({ kind: "fx", unit: "", decimals: 2, label: "Dollar/yen" });
    expect(resolveInstrument("EUR/USD")).toMatchObject({ kind: "fx", unit: "", decimals: 4, label: "Euro/dollar" });
  });
});

describe("resolveInstrument — commodities", () => {
  it("reads futures symbols, names and roots", () => {
    run([
      ["HG=F", null, null, "HG=F"],               // was "HG", Hamilton Insurance
      ["HG", "Copper", "Commodity", "HG=F"],
      ["HG", null, "Commodity", "HG=F"],
      ["Copper", null, null, "HG=F"],
      ["—", "Copper", "Commodity", "HG=F"],
      ["CL=F", null, null, "CL=F"],
      ["CL (WTI)", null, null, "CL=F"],
      ["CL (WTI futures)", null, null, "CL=F"],
      ["WTI", null, null, "CL=F"],
      ["WTI crude", null, null, "CL=F"],
      ["/CL", null, null, "CL=F"],
      ["BZ=F", null, null, "BZ=F"],
      ["Brent", null, null, "BZ=F"],
      ["NG=F", null, null, "NG=F"],
      ["NG", "Henry Hub nat gas", "Commodity", "NG=F"],
      ["NG", null, "Commodity", "NG=F"],
      ["GC", null, null, "GC=F"],
      ["GC=F", null, null, "GC=F"],
      ["XAU/USD", null, null, "GC=F"],
      ["XAUUSD", null, null, "GC=F"],
      ["Gold", null, null, "GC=F"],
      ["Gold (GC=F)", null, "Commodity", "GC=F"],
      ["SI=F", null, null, "SI=F"],
      ["Silver", null, null, "SI=F"],
      ["DXY", null, null, "DX=F"],
    ]);
  });

  it("lets the asset class decide letters that are both a company and a contract", () => {
    run([
      ["CL", "Colgate-Palmolive", "Equity / Stock", "CL"],
      ["CL", "WTI crude", "Commodity", "CL=F"],
      ["NG", "NovaGold", "Equity", "NG"],
      ["HG", "Hamilton Insurance", "Equity", "HG"],
      ["ZS", "Zscaler", "Equity", "ZS"],
      ["ZS", null, "Commodity", "ZS=F"],
      ["PL", "Planet Labs", null, "PL"],
      ["GOLD", "Gold.com", "Equity / Stock", "GOLD"],
      ["WTI", "W&T Offshore", "Equity", "WTI"],
      // No class and no name: the listed company, which is what a member typing it means.
      ["CL", null, null, "CL"],
    ]);
  });

  it("says when the letters alone aren't enough", () => {
    for (const t of ["CL", "HG", "ng", "SI", "LINK"]) expect(needsClass(t), t).toBe(true);
    for (const t of ["HG=F", "NVDA", "USD/JPY", "BTC", "GC=F", ""]) expect(needsClass(t), t).toBe(false);
  });

  it("does not turn a phrase ABOUT a commodity into the commodity", () => {
    run([
      ["—", "Copper producers (exposure to the 9.65% copper drop)", "Commodity", null],
      ["", "Brent crude cargo play", "Commodity", null],
      [null, "Gold miners", "Equity", null],
    ]);
  });

  it("prices cents-quoted grains without a dollar sign", () => {
    expect(resolveInstrument("Corn")).toMatchObject({ priced: "ZC=F", unit: "" });
    expect(resolveInstrument("HG=F")).toMatchObject({ unit: "$", label: "Copper", kind: "commodity" });
  });
});

describe("resolveInstrument — crypto", () => {
  it("reads the coin, not the trust that borrowed its letters", () => {
    run([
      ["BTC", null, null, "BTC-USD"],             // was priced as an ETF at $26
      ["BTC", null, "Crypto", "BTC-USD"],
      ["BTC", "Bitcoin", "Equity / Stock", "BTC-USD"],
      ["BTC-USD", null, null, "BTC-USD"],
      ["BTC/USD", null, null, "BTC-USD"],
      ["BTCUSD", null, null, "BTC-USD"],
      ["Bitcoin", null, null, "BTC-USD"],
      [null, "Bitcoin (BTC)", "Crypto", "BTC-USD"],
      ["ETH", null, "Crypto", "ETH-USD"],
      ["ETH", null, null, "ETH-USD"],
      ["eth/usdt", null, "Crypto", "ETH-USD"],
      ["SOL", null, "Crypto", "SOL-USD"],
      ["BTC", "Grayscale Bitcoin Mini Trust", "ETF", "BTC"],
    ]);
  });

  it("keeps listed vehicles as shares, and refuses to price an unknown coin as a stock", () => {
    run([
      ["IBIT", null, "Crypto / ETF", "IBIT"],
      ["MSTR", null, "Crypto", "MSTR"],
      ["LINK", null, "Crypto", "LINK-USD"],
      ["LINK", "Interlink Electronics", "Equity", "LINK"],
      ["QWXZ", null, "Crypto", null],
    ]);
  });

  it("does not call a two-instrument crypto idea one instrument", () => {
    run([["BTC-USD / IBIT", null, "Crypto / ETF", null]]);
  });
});

describe("resolveInstrument — indices and rates", () => {
  it("maps the names people use", () => {
    run([
      ["^GSPC", null, null, "^GSPC"], ["SPX", null, null, "^GSPC"], ["S&P 500", null, null, "^GSPC"],
      ["^NDX", null, null, "^NDX"], ["^VIX", null, null, "^VIX"], ["VIX", null, null, "^VIX"],
      ["^TNX", null, null, "^TNX"], ["US10Y", null, "Bond / Rates", "^TNX"],
    ]);
    expect(resolveInstrument("^TNX")).toMatchObject({ kind: "rate", unit: "%" });
    expect(resolveInstrument("^GSPC")).toMatchObject({ kind: "index", unit: "" });
  });

  it("will not grade a direction on a yield: buying the bond makes it fall", () => {
    expect(isGradeable(resolveInstrument("US10Y")!)).toBe(false);
    expect(isGradeable(resolveInstrument("TLT")!)).toBe(true);
    expect(isGradeable(resolveInstrument("USD/JPY")!)).toBe(true);
  });
});

describe("resolveInstrument — listed names", () => {
  it("passes plain symbols through", () => {
    run([
      ["NVDA", null, null, "NVDA"], ["googl", null, null, "GOOGL"], ["$FRO", null, null, "FRO"], ["T", null, null, "T"],
      ["NASDAQ: NVDA", null, null, "NVDA"], ["NVDA (Nvidia)", null, null, "NVDA"], ["FCX", "Freeport-McMoRan", "Commodity", "FCX"],
      ["USO", null, "ETF", "USO"], ["BNO (Brent ETF)", null, null, "BNO"], ["TLT", null, "Bond", "TLT"],
    ]);
    expect(resolveInstrument("GDX")?.kind).toBe("etf");
    expect(resolveInstrument("NVDA")).toMatchObject({ kind: "equity", unit: "$", label: "NVDA" });
  });

  it("spells share classes the way the provider does", () => {
    run([["BRK.B", null, null, "BRK-B"], ["BRK-B", null, null, "BRK-B"], ["BF.B", null, null, "BF-B"]]);
    expect(resolveInstrument("BRK.B")?.label).toBe("BRK.B");
  });

  it("keeps foreign listings whole, and never calls their price dollars", () => {
    run([
      ["7203.T", null, null, "7203.T"], ["0700.HK", null, null, "0700.HK"], ["700.HK", null, null, "0700.HK"],
      ["005930.KS", null, null, "005930.KS"], ["AZN.L", null, null, "AZN.L"], ["D05.SI", null, null, "D05.SI"],
      ["SHOP.TO", null, null, "SHOP.TO"], ["TSE: 7203", null, null, "7203.T"],
      ["YAGEO (Taiwan: 2327.TW / OTC ADR access)", null, "Equity", "2327.TW"],
      ["TYOYY (ADR) / 6976.T (Tokyo)", null, "Equity", "TYOYY"],
    ]);
    expect(resolveInstrument("7203.T")?.unit).toBe("");
  });

  it("reads the exchange from the note, so a foreign ticker isn't priced as a US namesake", () => {
    run([
      ["ESI (TSX) — verify listing", null, "Equity", "ESI.TO"], ["ACA (Paris) — verify", null, "Equity", "ACA.PA"], ["SIE (Xetra)", null, "Equity", "SIE.DE"],
      ["CBK (Commerzbank, Xetra)", null, "Equity", "CBK.DE"], ["ABBN (SIX)", null, "Equity", "ABBN.SW"], ["BESI (Euronext Amsterdam)", null, "Equity", "BESI.AS"],
      ["4185 (Tokyo) — verify", null, "Equity", "4185.T"], ["700 (HKEX)", null, "Equity", "0700.HK"], ["BA.L (LSE)", null, "Equity", "BA.L"], ["MRP.JO", null, null, "MRP.JO"],
      // Foreign, but not which exchange; or two of them.
      ["FRVIA (Euronext)", null, "Equity", null], ["SOI (Paris, London)", null, "Equity", null],
      // A New York listing of a foreign company, and a US fund, stay where they are.
      ["TSM (NYSE; also Taipei)", null, "Equity", "TSM"], ["TSM (Taiwan)", null, "Equity", "TSM"], ["EWJ (Tokyo-heavy ETF)", null, "ETF", "EWJ"], ["MRSNF (or MRSN on Euronext)", null, "Equity", "MRSNF"],
    ]);
  });
});

describe("resolveInstrument — text that is not one instrument", () => {
  it("takes the one real ticker out of a commented field", () => {
    run([["GLD (ETF) / miners — desk's gold theme", null, "ETF", "GLD"], ["FRO — crude tankers", null, null, "FRO"]]);
  });

  it("returns null for baskets rather than grading whichever came first", () => {
    run([
      ["CIFR / HUT", null, "Equity", null], ["PAAI, DCX, MKDW", null, "Equity", null], ["T / TMUS", null, "Equity", null],
      ["BNO (Brent ETF) / XLE", null, "ETF", null], ["ORKA / SPYR", null, null, null], ["NVDA and AMD", null, null, null],
      ["CIFR/HUT", null, null, null], ["XOM & CVX", null, null, null],
    ]);
  });

  it("returns null for prose and placeholders", () => {
    run([
      ["AI-infrastructure crowding — SELL / underweight high-multipl", null, "Equity", null],
      ["—", null, null, null], ["", null, null, null], [null, null, null, null], ["-", null, null, null], ["N/A", null, null, null],
      ["Basket", null, null, null], ["Various", null, null, null], ["regional banks", null, "Equity", null], ["123", null, null, null],
      ["Nike", null, null, null], ["ETF", null, null, null], ["none", null, null, null],
    ]);
  });
});

describe("resolveInstrument — stability", () => {
  it("is idempotent: a priced symbol resolves to itself", () => {
    for (const t of ["USD/JPY", "JPY", "EUR/USD", "HG=F", "Gold", "BTC", "^GSPC", "^TNX", "BRK.B", "7203.T", "0700.HK", "GLD", "NVDA", "SPX", "DXY"]) {
      const once = resolveInstrument(t, null, null)!;
      const twice = resolveInstrument(once.priced, null, null);
      expect(twice, t).toEqual(once);
    }
  });

  it("knows which symbols only Yahoo can answer", () => {
    for (const s of ["HG=F", "JPY=X", "^GSPC", "BTC-USD"]) expect(yahooOnly(s), s).toBe(true);
    for (const s of ["NVDA", "BRK-B", "7203.T"]) expect(yahooOnly(s), s).toBe(false);
  });
});
