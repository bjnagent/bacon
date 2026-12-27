import { expect, it, vi } from "vitest";
import type { Found } from "@/lib/listing";

const h = vi.hoisted(() => ({ found: { listing: null, missing: true } as unknown }));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), requireUser: async () => ({ sb: {}, user: { id: "u" } }) }));
vi.mock("@/lib/listing", () => ({ findListing: async () => h.found }));
import { POST } from "./route";

const follow = async (symbol: string, found: Found) => {
  h.found = found;
  const res = await POST(new Request("http://x/api/watchlist", { method: "POST", body: JSON.stringify({ symbol, asset_class: "Equity / Stock" }) }));
  return { status: res.status, error: (await res.json()).error as string };
};

it("turns a near miss away and offers what it was near, by name", async () => {
  const near = [{ symbol: "AAPL", name: "Apple" }, { symbol: "APC.DE", name: "Apple" }, { symbol: "AMAT", name: "Applied Materials" }];
  expect(await follow("APPL", { listing: null, missing: true, near })).toEqual({ status: 422, error: "Couldn’t find “APPL”. Did you mean Apple or Applied Materials?" });
});

it("says what to try when nothing is close", async () => {
  expect(await follow("ZZZZQQ", { listing: null, missing: true })).toEqual({ status: 422, error: "Couldn’t find “ZZZZQQ”. Try the company’s full name or its ticker." });
});
