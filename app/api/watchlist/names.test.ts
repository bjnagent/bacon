import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const known = vi.hoisted(() => ({ map: {} as Record<string, { symbol: string; name: string } | undefined> }));
vi.mock("@/lib/listing", () => ({ findListing: async (raw: string) => ({ listing: known.map[raw] ?? null, missing: false }) }));
import { betterSymbol, nameRows } from "./names";

const row = (symbol: string, asset_class = "Equity / Stock") => ({ id: `id-${symbol}`, symbol, asset_class });
let saved: { id: string; symbol: string }[], refuse: boolean;
const sb = { from: () => ({ update: ({ symbol }: { symbol: string }) => ({ eq: async (_: string, id: string) => {
  if (refuse) return { error: { code: "23505" } };
  saved.push({ id, symbol });
  return { error: null };
} }) }) } as unknown as SupabaseClient;

beforeEach(() => { saved = []; refuse = false; known.map = { NIKE: { symbol: "NKE", name: "Nike" }, NKE: { symbol: "NKE", name: "Nike" } }; });

describe("betterSymbol", () => {
  it("replaces a name saved as a ticker, and nothing else", () => {
    expect(betterSymbol(row("NIKE"), { symbol: "NKE", name: "Nike" })).toBe("NKE");
    expect(betterSymbol(row("NKE"), { symbol: "NKE", name: "Nike" })).toBeNull();
    expect(betterSymbol(row("NIKE"), null)).toBeNull();
    // The same shares, written two ways.
    expect(betterSymbol(row("BRK.B"), { symbol: "BRK-B", name: "Berkshire Hathaway" })).toBeNull();
  });
});

describe("nameRows", () => {
  it("names every row, and saves the ticker for one that was stored as a name", async () => {
    expect(await nameRows(sb, [row("NIKE"), row("ZZZZ")])).toEqual([
      { ...row("NIKE"), symbol: "NKE", name: "Nike" }, { ...row("ZZZZ"), name: null },
    ]);
    expect(saved).toEqual([{ id: "id-NIKE", symbol: "NKE" }]);
  });
  it("leaves a row alone when that company is already on the list", async () => {
    refuse = true;
    expect(await nameRows(sb, [row("NIKE")])).toEqual([{ ...row("NIKE"), name: "Nike" }]);
  });
  it("writes nothing when there is nothing to put right", async () => {
    await nameRows(sb, [row("NKE")]);
    expect(await nameRows(sb, [])).toEqual([]);
    expect(saved).toEqual([]);
  });
});
