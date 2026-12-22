import { describe, it, expect } from "vitest";
import { toTVSymbol } from "./TVLink";

describe("toTVSymbol", () => {
  it.each([
    ["nvda", "NVDA"], ["USD/JPY", "USDJPY"], ["JPY=X", "USDJPY"], ["EURUSD=X", "EURUSD"], ["HG=F", "HG1!"], ["BTC-USD", "BTCUSD"],
    ["^GSPC", "SPX"], ["^TNX", "US10Y"], ["7203.T", "TSE-7203"], ["0700.HK", "HKEX-700"], ["BRK.B", "BRK.B"], ["", ""],
  ])("%s is %s", (from, to) => expect(toTVSymbol(from)).toBe(to));
});
