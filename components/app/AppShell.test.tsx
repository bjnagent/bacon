// @vitest-environment jsdom
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invalidate } from "@/lib/clientCache";
import { useApp, type AppApi, type WatchItem } from "./AppContext";

// The address, as Next's router reports it to the shell.
const moved = new Set<() => void>();
for (const k of ["pushState", "replaceState"] as const) {
  const real = window.history[k].bind(window.history);
  window.history[k] = (...a: Parameters<History["pushState"]>) => { real(...a); moved.forEach((f) => f()); };
}
window.addEventListener("popstate", () => moved.forEach((f) => f()));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {} }),
  usePathname: () => useSyncExternalStore((f) => { moved.add(f); return () => moved.delete(f); }, () => window.location.pathname),
}));
// Today stays mounted behind the other tabs, so it always holds the shell's current API.
let app: AppApi;
vi.mock("@/components/screens/TodayScreen", () => ({ default: function Today() { app = useApp(); return null; } }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/track", () => ({ track: () => {} }));

import AppShell from "./AppShell";

const row = (id: string, symbol: string): WatchItem => ({ id, symbol, asset_class: "Equity / Stock" });
const PLAN = { plan: "pro", source: "trial", status: "trialing", provider: null, interval: null, periodEnd: null, cancelAtPeriodEnd: false, trialEndsAt: null, usage: {}, resetsAt: "2027-01-01" };
const ME = { user: { id: "u1", email: "a@x.test" }, plan: PLAN, limits: {}, features: [], watchlistMax: 40, themesMax: 5, trialDaysLeft: 6, billingOpen: false };

/** One answer per route, each held until it is let go. */
type Answer = { status?: number; body: unknown; wait?: Promise<void> };
let routes: Record<string, () => Answer>;
const calls: string[] = [];
const hold = () => { let go = () => {}; const wait = new Promise<void>((r) => { go = r; }); return { wait, go: () => act(async () => { go(); await new Promise((r) => setTimeout(r, 0)); }) }; };
const scrollTo = (y: number) => { Object.defineProperty(window, "scrollY", { value: y, configurable: true }); fireEvent.scroll(window); };
const called = (what: string) => calls.filter((c) => c === what).length;

beforeEach(() => {
  calls.length = 0;
  localStorage.clear();
  invalidate("/");
  scrollTo(0);
  window.scrollTo = vi.fn((_x: unknown, y?: number) => scrollTo(y ?? 0)) as unknown as typeof window.scrollTo;
  window.matchMedia = (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
  routes = {
    "GET /api/me": () => ({ body: ME }),
    "GET /api/watchlist": () => ({ body: { items: [row("n", "NVDA")] } }),
    "GET /api/settings": () => ({ body: { settings: { onboarded_at: "2026-01-01" } } }),
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    calls.push(key);
    const { status = 200, body, wait } = routes[key]?.() ?? { status: 404, body: { error: "no" } };
    await wait;
    return new Response(JSON.stringify(body), { status });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function open(path = "/") {
  window.history.pushState(null, "", path);
  render(<AppShell email="a@x.test" isAdmin={false} />);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const names = () => app.watchlist.map((w) => w.symbol);

describe("following a name", () => {
  it("survives the first list landing after it", async () => {
    const list = hold();
    routes["GET /api/watchlist"] = () => ({ body: { items: [row("n", "NVDA")] }, wait: list.wait });
    routes["POST /api/watchlist"] = () => ({ body: { item: row("p", "PLTR") } });
    await open();
    await act(async () => { await app.trackSymbol("PLTR"); });
    await list.go();
    expect(names()).toEqual(["NVDA", "PLTR"]);
    expect(app.watchlist.some((w) => w.id.startsWith("tmp-"))).toBe(false);
  });

  it("shows the server's row, not a stuck one, when it was already followed", async () => {
    await open();
    routes["POST /api/watchlist"] = () => ({ status: 409, body: { error: "Already tracked", code: "duplicate" } });
    routes["GET /api/watchlist"] = () => ({ body: { items: [row("n", "NVDA"), row("k", "NKE")] } });
    await act(async () => { expect(await app.trackSymbol("Nike")).toBe(true); });
    await waitFor(() => expect(app.watchlist.map((w) => w.id)).toEqual(["n", "k"]));
  });

  it("undoes a follow that is still being saved, once it has a row to remove", async () => {
    await open();
    const save = hold();
    routes["POST /api/watchlist"] = () => ({ body: { item: row("t1", "TSLA") }, wait: save.wait });
    routes["DELETE /api/watchlist/t1"] = () => ({ body: { ok: true } });
    let undone: Promise<boolean>;
    await act(async () => { void app.trackSymbol("TSLA"); });
    await act(async () => { undone = app.untrackSymbol("TSLA"); });
    await save.go();
    await act(async () => { expect(await undone).toBe(true); });
    expect(calls.filter((c) => c.startsWith("DELETE"))).toEqual(["DELETE /api/watchlist/t1"]);
    expect(names()).toEqual(["NVDA"]);
  });
});

describe("coming back to the app", () => {
  const show = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); });

  it("reads the plan and the watchlist again when they are over ten minutes old", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await open();
    await show();
    expect([called("GET /api/me"), called("GET /api/watchlist")]).toEqual([1, 1]);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    routes["GET /api/watchlist"] = () => ({ body: { items: [row("n", "NVDA"), row("x", "XOM")] } });
    await show();
    await waitFor(() => expect(names()).toEqual(["NVDA", "XOM"]));
    expect(called("GET /api/me")).toBe(2);
  });

  it("tries again when the connection comes back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await open();
    vi.setSystemTime(Date.now() + 11 * 60_000);
    vi.mocked(fetch).mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
    await show();
    routes["GET /api/watchlist"] = () => ({ body: { items: [row("x", "XOM")] } });
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(names()).toEqual(["XOM"]));
  });
});

describe("getting around", () => {
  const tabButton = (name: string) => screen.getAllByRole("button", { name }).at(-1)!;

  it("goes to the brief when Today is tapped on Headlines", async () => {
    await open("/news");
    fireEvent.click(tabButton("Today"));
    expect(window.location.pathname).toBe("/");
  });

  it("returns to where a tab was scrolled to after opening a name from it", async () => {
    await open();
    act(() => app.navigate("/watchlist"));
    scrollTo(500);
    act(() => app.openName("NVDA"));
    expect(window.scrollY).toBe(0);
    fireEvent.click(tabButton("Watchlist"));
    expect(window.scrollY).toBe(500);
  });

  it("returns to where a tab was scrolled to after the browser's Back left it", async () => {
    await open();
    act(() => app.navigate("/watchlist"));
    scrollTo(300);
    await act(async () => {
      window.history.back();
      await new Promise((r) => window.addEventListener("popstate", r, { once: true }));
      scrollTo(900); // the browser moves the page for Today while the Watchlist is still up
    });
    expect(window.location.pathname).toBe("/");
    fireEvent.click(tabButton("Watchlist"));
    expect(window.scrollY).toBe(300);
  });

  it("remembers which screen a name was opened from, through other names", async () => {
    await open();
    act(() => app.navigate("/watchlist"));
    act(() => app.openName("NVDA"));
    expect(app.nameFrom).toEqual({ label: "Watchlist", path: "/watchlist" });
    act(() => app.openName("AMD"));
    expect(app.nameFrom).toEqual({ label: "Watchlist", path: "/watchlist" });
    act(() => app.navigate("/analyze"));
    act(() => app.openName("XOM"));
    expect(app.nameFrom).toBeNull();
    act(() => app.navigate("/news"));
    act(() => app.openName("XOM"));
    expect(app.nameFrom).toEqual({ label: "Headlines", path: "/news" });
  });
});
