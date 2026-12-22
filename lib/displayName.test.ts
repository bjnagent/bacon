import { describe, it, expect } from "vitest";
import { shortName, tickerTag } from "./displayName";

describe("shortName", () => {
  it("keeps the tickers people say, and names the ones they don't", () => {
    expect(shortName("NVDA")).toBe("NVDA");
    expect(shortName("BRK.B")).toBe("BRK.B");
    expect(shortName("HG=F")).toBe("Copper");
    expect(shortName("BTC-USD")).toBe("Bitcoin");
    for (const s of ["HG=F", "^GSPC", "JPY=X", "BTC-USD", "CL=F"]) expect(shortName(s)).not.toMatch(/[=^]|-USD/);
  });
  it("leaves out the remarks the writer put beside a ticker", () => {
    expect(shortName("XLE (sector ETF proxy; single names to be screened)")).toBe("XLE");
    expect(shortName("SOXL (3x semis ETF) — trade the signal, not the leverage")).toBe("SOXL");
    expect(shortName("BA.L (LSE)")).toBe("BA.L");
  });
  it("falls back to what was written when it isn't one instrument", () => {
    expect(shortName("A grid-equipment maker")).toBe("A grid-equipment maker");
    expect(shortName(null)).toBe("");
  });
});

describe("tickerTag", () => {
  it("shows a readable tag or nothing", () => {
    expect(tickerTag("FRO", "Frontline")).toBe("FRO");
    expect(tickerTag("USD/JPY", "US dollar vs yen")).toBe("USD/JPY");
    expect(tickerTag("BTC-USD", "Bitcoin")).toBe("BTC");
    expect(tickerTag("HG=F", "Copper")).toBe("");
    expect(tickerTag("EQT", "EQT")).toBe("");
    expect(tickerTag("—", "x")).toBe("");
  });
});
