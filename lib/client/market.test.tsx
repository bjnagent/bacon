// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { PriceSeries } from "@/lib/marketTypes";

const apiFetch = vi.fn();
vi.mock("./api", () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a), useApi: () => ({ data: null, loading: false }) }));
import { __resetSeriesStore, refreshSeries, useSeries } from "./market";

const series = (symbol: string, live = false): PriceSeries => ({
  symbol, priced: symbol, label: symbol, kind: "equity", unit: "$", decimals: 2, points: [{ d: "2026-12-18", c: 1 }, { d: "2026-12-21", c: 2 }],
  last: 2, change: 1, changePct: 100, asOf: "2026-12-21", live, source: "t", usual: null,
});
const asked = () => apiFetch.mock.calls.map((c) => new URL(String(c[0]), "http://x").searchParams.get("symbols"));

beforeEach(() => {
  __resetSeriesStore();
  apiFetch.mockReset();
  apiFetch.mockImplementation((url: string) => {
    const syms = new URL(url, "http://x").searchParams.get("symbols")!.split(",");
    return Promise.resolve({ series: Object.fromEntries(syms.filter((s) => s !== "NOPE").map((s) => [s, series(s)])) });
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("useSeries", () => {
  it("merges everything asked for in the same tick into one request", async () => {
    const a = renderHook(() => useSeries(["FRO", "ccj"]));
    const b = renderHook(() => useSeries(["CCJ", "MSFT"]));
    await waitFor(() => expect(b.result.current.get("MSFT")).not.toBeNull());
    expect(asked()).toHaveLength(1);
    expect(asked()[0]!.split(",").sort()).toEqual(["CCJ", "FRO", "MSFT"]);
    expect(a.result.current.get("ccj")!.last).toBe(2);
  });

  it("remembers a symbol that has no price instead of asking again on every render", async () => {
    const h = renderHook(() => useSeries(["NOPE"]));
    await waitFor(() => expect(h.result.current.loading).toBe(false));
    expect(h.result.current.get("NOPE")).toBeNull();
    h.rerender();
    renderHook(() => useSeries(["NOPE"]));
    await act(async () => {});
    expect(asked()).toHaveLength(1);
  });

  it("answers null for no symbol and asks for nothing", async () => {
    const h = renderHook(() => useSeries([]));
    await act(async () => {});
    expect(h.result.current.get(null)).toBeNull();
    expect(asked()).toHaveLength(0);
  });

  it("keeps the last good price when a refresh fails", async () => {
    const h = renderHook(() => useSeries(["FRO"]));
    await waitFor(() => expect(h.result.current.get("FRO")).not.toBeNull());
    const real = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(real + 10 * 60_000);
    apiFetch.mockRejectedValueOnce(new Error("offline"));
    await act(async () => { refreshSeries(["FRO"]); await Promise.resolve(); });
    await waitFor(() => expect(asked()).toHaveLength(2));
    expect(h.result.current.get("FRO")!.last).toBe(2);
    vi.restoreAllMocks();
  });
});
