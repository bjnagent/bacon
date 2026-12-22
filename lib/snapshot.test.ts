import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readMarketWide } from "./snapshot";

const holding = (bundle: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { bundle } }) }) }) }) }) as unknown as SupabaseClient;
const fro = { ticker: "FRO", price: "24.10", changePct: "4.2%", volume: "3100000" };

describe("readMarketWide", () => {
  // A row written the same day by the release before this one.
  it("filters the raw movers an older bundle still holds, and tolerates missing lists", async () => {
    const mw = await readMarketWide(holding({ movers: [{ ticker: "GIXXR", price: "0.12", changePct: "310%", volume: "1200" }, fro], macro: [], sectors: [] }));
    expect(mw).toMatchObject({ movers: [fro], losers: [], mostActive: [] });
  });
  it("treats an empty bundle as absent", async () => {
    expect(await readMarketWide(holding({ movers: [], macro: [] }))).toBeNull();
    expect(await readMarketWide(holding({}))).toBeNull();
  });
});
