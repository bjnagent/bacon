import { afterEach, describe, expect, it, vi } from "vitest";
import { parseSearch, sameName, searchListings } from "./worldListings";

afterEach(() => vi.unstubAllGlobals());

const quotes = { quotes: [
  { symbol: "0941.HK", longname: "China Mobile Limited", shortname: "CHINA MOBILE", quoteType: "EQUITY" },
  { symbol: "BTC-USD", shortname: "Bitcoin USD", quoteType: "CRYPTOCURRENCY" },
  { symbol: "GDX", longname: "VanEck Gold Miners ETF", quoteType: "ETF" },
  { symbol: "NONAME", quoteType: "EQUITY" },
] };

describe("parseSearch", () => {
  it("keeps companies and funds that have a name, in the order given", () => {
    expect(parseSearch(quotes).map((c) => c.symbol)).toEqual(["0941.HK", "GDX"]);
    expect(parseSearch(quotes)[0].name).toBe("China Mobile");
  });
  it("reads an answer it doesn't recognise as nothing", () => {
    for (const bad of [null, undefined, {}, { quotes: "x" }, { quotes: [null, 3] }]) expect(parseSearch(bad)).toEqual([]);
  });
});

describe("sameName", () => {
  const found = [{ symbol: "A", name: "China Mobile Games" }, { symbol: "0941.HK", name: "China Mobile" }, { symbol: "B", name: "Chinatown Foods" }];
  it("prefers the exact name to one that only starts with it", () => {
    expect(sameName(found, "china mobile")?.symbol).toBe("0941.HK");
  });
  it("takes a name that starts with what was typed, as whole words, and nothing looser", () => {
    expect(sameName([found[0]], "China Mobile")?.symbol).toBe("A");
    expect(sameName([found[2]], "China")).toBeNull();
    expect(sameName(found, "Mobile")).toBeNull();
  });
});

describe("searchListings", () => {
  it("asks once for the same words", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(quotes)));
    vi.stubGlobal("fetch", fetchMock);
    expect(await searchListings("china mobile")).toHaveLength(2);
    expect(await searchListings(" China Mobile ")).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("says it couldn't check, rather than that nothing matched, and asks again next time", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 429 })));
    expect(await searchListings("minimax")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ quotes: [] }))));
    expect(await searchListings("minimax")).toEqual([]);
  });
});
