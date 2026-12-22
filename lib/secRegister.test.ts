import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const REGISTER = { 0: { cik_str: 320187, ticker: "NKE", title: "NIKE, Inc." } };
type Mod = typeof import("./fundamentals");
let lib: Mod, fetchMock: ReturnType<typeof vi.fn>, answer: () => Promise<Response>;

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-12-22T09:00:00Z") });
  answer = async () => new Response(JSON.stringify(REGISTER));
  fetchMock = vi.fn(() => answer());
  vi.stubGlobal("fetch", fetchMock);
  vi.resetModules();
  lib = await import("./fundamentals");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the SEC register", () => {
  it("is downloaded once, however many names are looked up at the same moment", async () => {
    const found = await Promise.all(Array.from({ length: 100 }, () => lib.tickerForName("Nike", new AbortController().signal)));
    expect(new Set(found)).toEqual(new Set(["NKE"]));
    await lib.companyList();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("lets one caller give up without spoiling it for the others", async () => {
    let send!: (r: Response) => void;
    answer = () => new Promise((resolve) => { send = resolve; });
    const hurried = new AbortController();
    const a = lib.companyList(hurried.signal), b = lib.companyList(new AbortController().signal);
    hurried.abort();
    expect(await a).toEqual([]);
    send(new Response(JSON.stringify(REGISTER)));
    expect((await b).map((c) => c.symbol)).toEqual(["NKE"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("isn't asked again straight after a failure, but is a little later", async () => {
    answer = async () => new Response("", { status: 503 });
    expect(await lib.companyList()).toEqual([]);
    expect(await lib.companyList()).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    answer = async () => new Response(JSON.stringify(REGISTER));
    vi.advanceTimersByTime(31_000);
    expect(await lib.companyList()).toHaveLength(1);
  });
});
