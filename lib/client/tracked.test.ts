import { describe, it, expect } from "vitest";
import { mergeWatchlist, sameInstrument } from "./tracked";

describe("sameInstrument", () => {
  it("matches a tracked name however it is written", () => {
    expect(sameInstrument({ symbol: "NVDA", asset_class: "equity" }, " nvda ")).toBe(true);
    expect(sameInstrument({ symbol: "HG", asset_class: "commodity" }, "HG=F")).toBe(true);
    expect(sameInstrument({ symbol: "BTC", asset_class: "crypto" }, "BTC-USD", "crypto")).toBe(true);
  });
  it("keeps different instruments apart", () => {
    expect(sameInstrument({ symbol: "HG", asset_class: "equity" }, "HG=F", "commodity")).toBe(false);
    expect(sameInstrument({ symbol: "JPY", asset_class: "fx" }, "USD/JPY", "fx")).toBe(false);
    expect(sameInstrument({ symbol: "NVDA", asset_class: "equity" }, "")).toBe(false);
  });
});

describe("mergeWatchlist", () => {
  const row = (id: string, symbol = id) => ({ id, symbol, asset_class: "Equity / Stock" });

  it("is the server's list when nothing changed meanwhile", () => {
    expect(mergeWatchlist([row("a"), row("b")], [row("a")], [row("a")])).toEqual([row("a"), row("b")]);
    expect(mergeWatchlist([row("b")], [row("a"), row("b")], [row("a"), row("b")])).toEqual([row("b")]);
  });
  it("keeps a name followed while the answer was on its way, saved or still saving", () => {
    expect(mergeWatchlist([row("a")], [row("tmp-PLTR", "PLTR")], [])).toEqual([row("a"), row("tmp-PLTR", "PLTR")]);
    expect(mergeWatchlist([row("a")], [row("a"), row("p", "PLTR")], [row("a")])).toEqual([row("a"), row("p", "PLTR")]);
  });
  it("shows a name once when the answer already holds it", () => {
    expect(mergeWatchlist([row("p", "PLTR")], [row("tmp-PLTR", "PLTR")], [])).toEqual([row("p", "PLTR")]);
  });
  it("doesn't bring back a name unfollowed meanwhile", () => {
    expect(mergeWatchlist([row("a"), row("b")], [row("b")], [row("a"), row("b")])).toEqual([row("b")]);
  });
});
