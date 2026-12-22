import { describe, it, expect } from "vitest";
import { buildTape, TAPE, toPriceSeries } from "./series";
import { resolveInstrument } from "./instruments";
import type { DailySeries } from "./market";

/** Newest-first bars, as the cache holds them. */
const series = (ticker: string, closes: number[], from = "2026-12-21"): DailySeries => ({
  ticker, bars: closes.map((close, i) => ({ date: new Date(Date.parse(`${from}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10), close })),
});
const wiggle = (n: number, base: number) => Array.from({ length: n }, (_, i) => base * (1 + (i % 2 ? 0.01 : -0.01)));

describe("toPriceSeries", () => {
  it("turns newest-first bars into an oldest-first series that dates its last price", () => {
    const s = toPriceSeries("FRO", resolveInstrument("FRO")!, series("FRO", [22, 20, 21]), 120)!;
    expect(s.points.map((p) => p.c)).toEqual([21, 20, 22]);
    expect(s).toMatchObject({ symbol: "FRO", priced: "FRO", last: 22, change: 2, asOf: "2026-12-21", live: false, unit: "$", kind: "equity" });
    expect(s.changePct).toBeCloseTo(10);
  });
  it("answers under the symbol asked for and says what was priced", () => {
    expect(toPriceSeries("USD/JPY", resolveInstrument("USD/JPY")!, series("JPY=X", [155, 156]), 120)).toMatchObject({ symbol: "USD/JPY", priced: "JPY=X", label: "Dollar/yen", unit: "", kind: "fx" });
  });
  it("leaves the move out when there is no earlier close", () => {
    expect(toPriceSeries("FRO", resolveInstrument("FRO")!, series("FRO", [22]), 120)).toMatchObject({ change: null, changePct: null, usual: null });
  });
  it("is null without closes, even with a live quote", () => {
    expect(toPriceSeries("BTC", resolveInstrument("BTC")!, null, 120, { ticker: "BTC-USD", price: 1, changePct: 0, at: "x", source: "Coinbase", live: true } as never)).toBeNull();
  });
  it("carries the usual range to a date 21 sessions out", () => {
    const u = toPriceSeries("FRO", resolveInstrument("FRO")!, series("FRO", wiggle(200, 20)), 120)!.usual!;
    expect(u.sessions).toBe(21);
    expect(u.until).toBe("2027-01-22");
    expect(u.lo).toBeLessThan(u.mid);
    expect(u.mid).toBeLessThan(u.hi);
  });
  it("centres the range on the last price, whatever the trend was", () => {
    // Doubled over the window: a drifting band would sit above the price.
    const rising = Array.from({ length: 200 }, (_, i) => 40 * Math.exp((-i * Math.LN2) / 200) * (1 + (i % 2 ? 0.01 : -0.01)));
    const s = toPriceSeries("FRO", resolveInstrument("FRO")!, series("FRO", rising), 120)!;
    expect(s.usual!.mid).toBe(s.last);
    expect((s.usual!.hi / s.last) * (s.usual!.lo / s.last)).toBeCloseTo(1, 10);   // same swing either way, in log terms
  });
  it("starts the range from a live price when that is what is shown", () => {
    const ins = resolveInstrument("BTC-USD")!, bars = series("BTC-USD", wiggle(200, 90_000));
    const closed = toPriceSeries("BTC-USD", ins, bars, 120)!;
    const live = toPriceSeries("BTC-USD", ins, bars, 120, { ticker: "BTC-USD", price: closed.last * 1.1, changePct: 4, at: "2026-12-22T14:00:00Z", source: "Coinbase", live: true } as never)!;
    expect(live).toMatchObject({ live: true, asOf: "2026-12-22T14:00:00Z", changePct: 4 });
    expect(live.usual!.mid / closed.usual!.mid).toBeCloseTo(1.1);
  });
});

describe("buildTape", () => {
  const all = new Map(TAPE.map((t) => [t.symbol, series(t.symbol, t.symbol === "^TNX" ? [4.25, 4.2] : [101, 100])]));
  it("keeps reading order and gives a yield's move in points", () => {
    const tape = buildTape(all);
    expect(tape.map((t) => t.label)).toEqual(["S&P 500", "Nasdaq 100", "10-year", "Gold", "Brent", "Copper", "Dollar/yen", "Bitcoin", "VIX"]);
    const y = tape.find((t) => t.key === "us10y")!;
    expect(y).toMatchObject({ unit: "%", changeUnit: "pt", value: 4.25 });
    expect(y.change).toBeCloseTo(0.05);
    expect(tape[0].change).toBeCloseTo(1);
  });
  it("leaves out an index it can't price instead of standing an ETF in for it", () => {
    const tape = buildTape(new Map([...all].filter(([k]) => k !== "^GSPC").concat([["SPY", series("SPY", [692, 690])]])));
    expect(tape.map((t) => t.key)).not.toContain("spx");
    expect(tape).toHaveLength(8);
  });
});
