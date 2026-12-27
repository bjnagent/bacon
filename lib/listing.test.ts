import { beforeEach, describe, expect, it, vi } from "vitest";

const reg = vi.hoisted(() => ({ list: [] as { symbol: string; name: string }[], down: false }));
const world = vi.hoisted(() => ({ found: [] as { symbol: string; name: string }[] | null }));
vi.mock("./fundamentals", () => ({
  companyList: async () => { if (reg.down) throw new Error("down"); return reg.list; },
  isKnownTicker: async (t: string) => reg.list.some((c) => c.symbol === t.toUpperCase().replace(/\./g, "-")),
  tickerForName: async (n: string) => reg.list.find((c) => c.name.toLowerCase() === n.toLowerCase())?.symbol ?? null,
  nameKey: (s: string) => s.trim().toLowerCase(),
}));
vi.mock("./worldListings", async (orig) => ({ ...(await orig<typeof import("./worldListings")>()), searchListings: async () => world.found }));
import { findListing } from "./listing";

beforeEach(() => { reg.list = [{ symbol: "NKE", name: "Nike" }]; reg.down = false; world.found = []; });

describe("findListing", () => {
  it("turns a company's name into its ticker", async () => {
    expect(await findListing("NIKE", "Equity / Stock")).toEqual({ listing: { symbol: "NKE", name: "Nike" }, missing: false });
    expect((await findListing("nke", "Equity / Stock")).listing).toEqual({ symbol: "NKE", name: "Nike" });
  });
  it("finds a company listed outside the US", async () => {
    world.found = [{ symbol: "0941.HK", name: "China Mobile" }];
    expect((await findListing("China Mobile", "Equity / Stock")).listing).toEqual({ symbol: "0941.HK", name: "China Mobile" });
  });
  it("already knows commodities, coins and currencies", async () => {
    expect((await findListing("copper", "Commodity")).listing).toEqual({ symbol: "COPPER", name: "Copper" });
  });
  it("names the big funds itself, with nothing to wait for", async () => {
    reg.down = true; world.found = null;
    expect((await findListing("gdx", "ETF / Fund")).listing).toEqual({ symbol: "GDX", name: "Gold miners" });
  });
  it("only says something doesn't exist when it could check", async () => {
    expect(await findListing("Zzyzx Widgets", "Equity / Stock")).toEqual({ listing: null, missing: true });
    world.found = null;
    expect(await findListing("Zzyzx Widgets", "Equity / Stock")).toEqual({ listing: null, missing: false });
    // Near misses came back, so it isn't nothing; but none is what was typed, so it won't pick one.
    world.found = [{ symbol: "X", name: "Widget Works" }];
    expect(await findListing("Zzyzx Widgets", "Equity / Stock")).toEqual({ listing: null, missing: false });
  });
  it("still answers from the wider search when the register is down", async () => {
    reg.down = true; world.found = [{ symbol: "NKE", name: "Nike" }];
    expect((await findListing("Nike", "Equity / Stock")).listing?.symbol).toBe("NKE");
  });
});
