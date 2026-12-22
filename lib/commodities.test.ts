import { describe, it, expect, vi, afterEach } from "vitest";
import { isMonthlyLevel } from "./commodities";

// What an instrument is, and what it is priced on, is tested in instruments.test.ts.

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

describe("isMonthlyLevel", () => {
  // FRED's copper is a monthly average. Unlabelled, it became "copper fell 9.65% today" three days running.
  it("knows copper is a monthly average and the rest are daily", () => {
    expect(isMonthlyLevel("copper")).toBe(true);
    for (const k of ["wti", "brent", "natgas", "eur", "gbp", "jpy", "nonsense"]) expect(isMonthlyLevel(k)).toBe(false);
  });
});

describe("getCommodityFxSignals", () => {
  const load = async (fetch: (u: URL) => unknown) => {
    vi.stubEnv("FRED_API_KEY", "k");
    vi.resetModules();
    vi.stubGlobal("fetch", vi.fn(async (u: URL) => ({ ok: true, json: async () => fetch(new URL(u)) })));
    return (await import("./commodities")).getCommodityFxSignals();
  };
  it("carries each reading's own date and skips FRED's '.' gaps", async () => {
    const { commodities, fx } = await load((u) => ({
      observations: u.searchParams.get("series_id") === "DCOILBRENTEU" ? [{ date: "2026-12-15", value: "." }, { date: "2026-12-14", value: "66.00" }, { date: "2026-12-11", value: "60.00" }] : [],
    }));
    expect(commodities).toEqual([{ key: "brent", label: "Brent crude", value: "66.00", unit: " $/bbl", changePct: "+10.00%", asOf: "2026-12-14", kind: "commodity" }]);
    expect(fx).toEqual([]);
  });
});
