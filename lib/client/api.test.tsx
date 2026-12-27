// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { cachedJson, invalidate } from "@/lib/clientCache";
import { apiFetch, apiStream, ApiError, useApi } from "./api";
import { refreshStale } from "./stale";

const fetchMock = vi.fn<typeof fetch>();
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const assign = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  assign.mockReset();
  sessionStorage.clear();
  invalidate("/");
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("location", { ...window.location, pathname: "/analyze/NVDA", search: "?x=1", assign });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("a session that has ended", () => {
  const gone = () => answer({ error: "Not signed in", code: "unauthenticated" }, 401);
  const calls: [string, () => Promise<unknown>][] = [
    ["apiFetch", () => apiFetch("/api/x")],
    ["apiStream", () => apiStream("/api/x", {}, () => {})],
    ["cachedJson", () => cachedJson("/api/x")],
  ];

  it.each(calls)("%s goes to sign in once, and says where to come back to", async (_name, call) => {
    fetchMock.mockImplementation(async () => gone());
    await call().catch(() => {});
    await call().catch(() => {});
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("/login?next=%2Fanalyze%2FNVDA%3Fx%3D1");
  });

  it("stays put for any other refusal", async () => {
    fetchMock.mockImplementation(async () => answer({ error: "That password is wrong.", code: "bad_password" }, 401));
    await expect(apiFetch("/api/account/password")).rejects.toThrow("That password is wrong.");
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("apiStream", () => {
  it("says the connection dropped, in words, when the reply is cut off", async () => {
    let pulls = 0;
    const body = new ReadableStream({ pull(c) { if (pulls++) c.error(new TypeError("network error")); else c.enqueue(new TextEncoder().encode("Half a")); } });
    fetchMock.mockResolvedValue(new Response(body));
    const err = await apiStream("/api/brief", undefined, () => {}).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: "offline", message: "The connection dropped before this finished. Check your connection and try again." });
  });

  it("lets a stop the member asked for through as it is", async () => {
    const body = new ReadableStream({ pull(c) { c.error(new DOMException("stopped", "AbortError")); } });
    fetchMock.mockResolvedValue(new Response(body));
    await expect(apiStream("/api/chat", {}, () => {})).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("useApi when the app comes back", () => {
  const show = async (minutesLater: number) => {
    vi.setSystemTime(Date.now() + minutesLater * 60_000);
    await act(async () => { refreshStale(); await Promise.resolve(); });
  };

  it("reads again what is over ten minutes old, quietly, and leaves the rest", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchMock.mockImplementation(async () => answer({ n: fetchMock.mock.calls.length }));
    const { result } = renderHook(() => useApi<{ n: number }>("/api/brief", 60_000));
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));

    await show(9);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await show(2);
    expect(result.current.loading).toBe(false);
    await waitFor(() => expect(result.current.data).toEqual({ n: 2 }));
  });

  it("keeps showing what it has when that read fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchMock.mockImplementationOnce(async () => answer({ n: 1 })).mockRejectedValue(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useApi<{ n: number }>("/api/brief", 60_000));
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));
    await show(60);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ data: { n: 1 }, error: null });
  });

  it("doesn't put back an answer it has already shown over a local edit", async () => {
    fetchMock.mockImplementation(async () => answer({ n: 1 }));
    const { result } = renderHook(() => useApi<{ n: number }>("/api/settings", 60_000));
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }));
    act(() => result.current.setData({ n: 5 }));
    await act(async () => { refreshStale(); await Promise.resolve(); });
    expect(result.current.data).toEqual({ n: 5 });
  });
});
