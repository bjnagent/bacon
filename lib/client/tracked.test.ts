import { describe, it, expect } from "vitest";
import { sameInstrument } from "./tracked";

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
