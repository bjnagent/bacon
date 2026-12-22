// POST /api/brief/roi: the $10,000-per-idea hypothetical prices what each idea
// names, in its own unit, and says why it skipped the ones it did.
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ items: [] as unknown[], saved: null as Record<string, unknown> | null, asked: [] as string[] }));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), requireUser: async () => ({ user: { id: "u" }, sb: {
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "b", brief_date: "2026-12-20", items: h.items }, error: null }) }) }),
    update: (p: Record<string, unknown>) => ({ eq: async () => { h.saved = p; } }),
  }),
} }) }));
const CLOSES: Record<string, [number, number]> = { "HG=F": [5, 5.5], "JPY=X": [150, 153], FRO: [20, 18], SPY: [600, 606] };
vi.mock("@/lib/priceCache", () => ({ getCachedSeriesMany: async (_: unknown, symbols: string[]) => {
  h.asked = symbols;
  // The brief is dated on a Sunday: the entry is Friday's close.
  return new Map(symbols.filter((s) => CLOSES[s]).map((s) => [s, { ticker: s, bars: [{ date: "2026-12-21", close: CLOSES[s][1] }, { date: "2026-12-18", close: CLOSES[s][0] }] }]));
} }));

import { POST } from "./route";

const idea = (name: string, ticker: string, cls: string, action = "Buy — x") => ({ name, ticker, cls, action });
const run = async (...items: unknown[]) => {
  h.items = items;
  return (await POST(new Request("https://bacon.test/api/brief/roi", { method: "POST", body: JSON.stringify({ id: "b" }) }))).json();
};
beforeEach(() => { h.saved = null; h.asked = []; });

describe("POST /api/brief/roi", () => {
  it("prices the instrument, not the letters", async () => {
    const { results, totals } = await run(idea("Copper", "HG", "Commodity"), idea("Dollar/yen", "USD/JPY", "FX"), idea("Frontline", "FRO", "Equity"));
    expect(h.asked).toEqual(["HG=F", "JPY=X", "FRO", "SPY"]);
    expect(results).toMatchObject([
      { ticker: "Copper", entryDate: "2026-12-18", quoteKind: "commodity", entryQuote: "$5.00", asOfQuote: "$5.50" },
      { ticker: "Dollar/yen", quoteKind: "fx", entryQuote: "150.00", asOfQuote: "153.00" },
      { ticker: "FRO", asOfDate: "2026-12-21" },
    ]);
    expect(results[2]).not.toHaveProperty("quoteKind");
    expect(totals).toMatchObject({ count: 3, invested: 30_000 });
    expect(totals.roiPct).toBeCloseTo((10 + 2 - 10) / 3, 6);
    expect(totals.spyPct).toBeCloseTo(1, 6);
    expect(h.saved).toHaveProperty("roi");
  });
  it("skips baskets, yields, bearish calls and names with no history, with a reason", async () => {
    const { results, totals } = await run(idea("Miners", "CIFR / HUT", "Equity"), idea("10-year yield", "^TNX", "Bond"), idea("Frontline", "FRO", "Equity", "Avoid — rates are falling"), idea("New listing", "NEWCO", "Equity"));
    expect(results.map((r: { skipped?: string }) => r.skipped)).toEqual([
      "Doesn't name one thing that can be priced", "A yield, not something you can buy", "The call was that it would fall, so nothing is bought", "No price history for that day",
    ]);
    expect(totals).toBeNull();
    expect(h.saved).toBeNull();
  });
});
