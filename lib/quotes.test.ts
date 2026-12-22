import { describe, it, expect } from "vitest";
import { getQuotes, isCryptoPair } from "./quotes";

// The tier split decides whether a number is presented as live or as a delayed
// close, so it has to be exact — an equity misrouted to the crypto path would
// be labelled real-time.
describe("isCryptoPair", () => {
  it("recognises the pair form the ticker parser preserves", () => {
    expect(isCryptoPair("BTC-USD")).toBe(true);
    expect(isCryptoPair("ETH-USD")).toBe(true);
    expect(isCryptoPair("SOL-USDT")).toBe(true);
    expect(isCryptoPair("btc-usd")).toBe(true);
  });

  it("does not claim equities, ETFs or foreign listings", () => {
    for (const t of ["AAPL", "SPY", "BRK.B", "0700.HK", "7203.T", "D05.SI"]) {
      expect(isCryptoPair(t)).toBe(false);
    }
  });

  // Yahoo FX carries a suffix, not a pair, and has no real-time source here.
  it("does not treat FX as a crypto pair", () => {
    expect(isCryptoPair("EURUSD=X")).toBe(false);
  });
});

describe("getQuotes", () => {
  const closes = async (priced: string) => ({ ticker: priced, bars: [{ date: "2026-12-21", close: 156 }, { date: "2026-12-18", close: 150 }] });
  // "USD/JPY" used to be quoted as USD, a leveraged chip fund.
  it("prices what the symbol names and answers under what was asked", async () => {
    const q = await getQuotes(["usd/jpy", "FRO"], closes);
    expect(q["USD/JPY"]).toMatchObject({ symbol: "JPY=X", price: 156, at: "2026-12-21", live: false });
    expect(q["USD/JPY"].changePct).toBeCloseTo(4, 9);
    expect(q.FRO.symbol).toBe("FRO");
  });
  it("leaves out what names nothing, and what has no price", async () => {
    expect(await getQuotes(["CIFR / HUT"], closes)).toEqual({});
    expect(await getQuotes(["FRO"], async () => null)).toEqual({});
  });
});
