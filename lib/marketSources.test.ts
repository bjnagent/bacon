// Which source answers for a price, and when the metered one is asked at all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const NOW = new Date("2026-12-24T12:00:00Z");   // Thursday 7am in New York: Wednesday the 23rd is the newest close
const REGISTER = { 0: { cik_str: 1, ticker: "ACME", title: "Acme Inc" } };

type Reply = Response | Error;
let yahoo: (url: string) => Reply, alpha: (url: string) => Reply, asked: string[];
let lib: typeof import("./market");

const day = (d: string) => Date.parse(`${d}T14:30:00Z`) / 1000;
const chart = (dates: string[], events?: unknown) => new Response(JSON.stringify({
  chart: { result: [{ timestamp: dates.map(day), indicators: { quote: [{ close: dates.map((_, i) => 100 + i) }] }, events }] },
}));
const daily = (...dates: string[]) => new Response(JSON.stringify({ "Time Series (Daily)": Object.fromEntries(dates.map((d) => [d, { "4. close": "50" }])) }));
const unknown = () => new Response(JSON.stringify({ chart: { result: null, error: { code: "Not Found" } } }), { status: 404 });
const down = () => new Response("", { status: 503 });
const count = (host: string) => asked.filter((u) => u.includes(host)).length;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("MARKET_DATA_API_KEY", "SECRETKEY");
  asked = [];
  yahoo = unknown; alpha = () => daily();
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = String(input);
    asked.push(url);
    const r = url.includes("yahoo") ? yahoo(url) : url.includes("alphavantage") ? alpha(url) : new Response(JSON.stringify(REGISTER));
    if (r instanceof Error) throw r;
    return r;
  });
  vi.resetModules();
  lib = await import("./market");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("a name nobody lists", () => {
  it("costs one request, then none for a few hours", async () => {
    expect(await lib.getDailySeries("ZQA")).toBeNull();
    expect(await lib.getDailySeries("ZQA")).toBeNull();
    expect(asked).toHaveLength(1);
    expect(count("alphavantage")).toBe(0);
    vi.advanceTimersByTime(4 * 60 * 60 * 1000);
    await lib.getDailySeries("ZQA");
    expect(asked).toHaveLength(2);
  });

  it("isn't put to the metered source while Yahoo is down either", async () => {
    yahoo = down;
    await expect(lib.getDailySeries("ZQA")).rejects.toThrow();
    expect(count("alphavantage")).toBe(0);
  });

  it("isn't remembered as unknown when Yahoo merely failed", async () => {
    yahoo = down;
    await expect(lib.getDailySeries("ZQB")).rejects.toThrow();
    yahoo = () => chart(["2026-12-22", "2026-12-23"]);
    expect((await lib.getDailySeries("ZQB"))?.bars).toHaveLength(2);
  });
});

describe("the backup source", () => {
  it("answers for a listed share or a known fund when Yahoo is down", async () => {
    yahoo = down;
    alpha = () => daily("2026-12-22", "2026-12-23");
    expect((await lib.getDailySeries("ACME"))?.bars[0].date).toBe("2026-12-23");
    expect((await lib.getDailySeries("SMH"))?.bars[0].date).toBe("2026-12-23");
  });

  it("is asked when Yahoo has lost track of a name, and the newer series wins", async () => {
    yahoo = () => chart(["2026-11-27", "2026-11-30"]);
    alpha = () => daily("2026-12-22", "2026-12-23");
    expect((await lib.getDailySeries("ACME"))?.bars[0].date).toBe("2026-12-23");
  });

  it("is left alone when Yahoo is only a session late", async () => {
    yahoo = () => chart(["2026-12-21", "2026-12-22"]);
    expect((await lib.getDailySeries("ACME"))?.bars[0].date).toBe("2026-12-22");
    expect(count("alphavantage")).toBe(0);
  });

  it("never replaces newer closes with a longer history that stops earlier", async () => {
    yahoo = () => chart(["2026-12-22", "2026-12-23"]);
    alpha = () => daily("2026-01-02", "2026-11-27", "2026-11-30");
    expect((await lib.getDailySeries("ACME", "2026-06-01"))?.bars[0].date).toBe("2026-12-23");
  });

  it("isn't asked again for a name it had nothing better for", async () => {
    yahoo = () => chart(["2026-12-22", "2026-12-23"]);   // listed this week: no source goes back further
    alpha = () => daily("2026-12-22", "2026-12-23");
    await lib.getDailySeries("ACME", "2026-06-01");
    const first = count("alphavantage");
    vi.advanceTimersByTime(31 * 60 * 1000);
    await lib.getDailySeries("ACME", "2026-06-01");
    expect(count("yahoo")).toBe(2);
    expect(count("alphavantage")).toBe(first);
  });

  it("keeps the short history when the full one is refused", async () => {
    yahoo = down;
    alpha = (url) => (url.includes("outputsize=full") ? new Response(JSON.stringify({ Information: "premium" })) : daily("2026-12-22", "2026-12-23"));
    expect((await lib.getDailySeries("ACME", "2026-06-01"))?.bars).toHaveLength(2);
  });

  it("doesn't pass on the provider's own words, which can repeat the key", async () => {
    yahoo = down;
    alpha = () => new Response(JSON.stringify({ Information: "We have detected your API key as SECRETKEY" }));
    const err = await lib.getDailySeries("ACME").catch((e: Error) => e);
    expect(String(err)).toMatch(/Alpha Vantage/);
    expect(String(err)).not.toContain("SECRETKEY");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await lib.getMarketSignals();
    expect(JSON.stringify(warn.mock.calls)).toContain("Alpha Vantage");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("SECRETKEY");
  });
});

describe("splits", () => {
  it("come with the prices", async () => {
    yahoo = () => chart(["2026-12-22", "2026-12-23"], { splits: { x: { date: day("2026-12-23"), numerator: 10, denominator: 1, splitRatio: "10:1" } } });
    expect((await lib.getDailySeries("ACME"))?.splits).toEqual([{ date: "2026-12-23", ratio: "10-for-1" }]);
    expect(asked[0]).toContain("events=split");
  });
});
