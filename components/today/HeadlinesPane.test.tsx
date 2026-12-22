// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { AppCtx, type AppApi } from "@/components/app/AppContext";
import type { PriceSeries } from "@/lib/marketTypes";
import HeadlinesPane from "./HeadlinesPane";

const responses: Record<string, unknown> = {};
vi.mock("@/lib/clientCache", () => ({
  cachedJson: (url: string) => Promise.resolve(responses[url] ?? {}),
  invalidate: () => {},
}));
// Prices come from the shared store; here only TSM and copper have one.
const priced: Record<string, Partial<PriceSeries>> = {
  TSM: { kind: "equity", change: -2.7, changePct: -0.9 },
  "HG=F": { kind: "commodity", change: 0.04, changePct: 0.8 },
};
vi.mock("@/lib/client/market", () => ({
  useSeries: () => ({ get: (s: string | null) => (s && priced[s] ? { points: [], ...priced[s] } : null), loading: false }),
  refreshSeries: () => {},
}));

function fakeApp(over: Partial<AppApi> = {}): AppApi {
  return {
    route: { tab: "today", sub: "news" }, navigate: vi.fn(), openName: vi.fn(), openAnalyze: vi.fn(), analyzeRequest: null,
    openChat: vi.fn(), openSearch: vi.fn(), email: "a@b.c", isAdmin: false, me: null, refreshMe: vi.fn(async () => {}),
    can: () => true, remaining: () => 5, watchlist: [], watchlistLoaded: true, watchlistError: false, refreshWatchlist: vi.fn(async () => {}),
    isTracked: () => false, trackSymbol: vi.fn(async () => true), untrackSymbol: vi.fn(async () => true),
    ...over,
  };
}

function renderPane(app: AppApi = fakeApp()) {
  const wrap = ({ children }: { children: ReactNode }) => <AppCtx.Provider value={app}>{children}</AppCtx.Provider>;
  render(<HeadlinesPane active />, { wrapper: wrap });
  return app;
}

const row = (headline: string, signal: string, symbol = "TSM", asset_class = "Equity / Stock") => ({
  id: headline, headline, source: "Reuters", why: "Why text.", symbol, asset_class, signal, recency: "2h", created_at: new Date().toISOString(),
});

beforeEach(() => {
  for (const k of Object.keys(responses)) delete responses[k];
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
    result: { intro: "Scanned the wires.", note: "Paraphrased; verify at the source.", items: [{ head: "Fresh one", source: "FT", why: "w", ticker: "CCJ", cls: "Equity", signal: "Upgrade", when: "1h" }] },
  }), { status: 200 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("HeadlinesPane", () => {
  it("lists credited headlines with the last move of the name, and filters them by direction", async () => {
    responses["/api/news"] = { items: [row("Chipmaker lifts outlook", "constructive"), row("Software guide disappoints", "cautious", "PLTR"), row("Yields slip", "Macro", "—")] };
    renderPane();

    const first = (await screen.findByRole("button", { name: /^Chipmaker lifts outlook/ })).closest("li")!;
    expect(first.textContent).toContain("Why text.");
    expect(first.textContent).toContain("TSM");
    expect(first.textContent).toContain("−0.9%");
    expect(screen.getAllByText("Reuters")).toHaveLength(3);
    // No price is said, not guessed; a headline about no one name shows neither.
    expect(screen.getByRole("button", { name: /^Software guide/ }).closest("li")!.textContent).toContain("No price");
    expect(screen.getByText("Yields slip").closest("li")!.textContent).not.toMatch(/No price|%/);

    fireEvent.click(screen.getByRole("button", { name: /^Negative/ }));
    expect(screen.queryByText("Chipmaker lifts outlook")).toBeNull();
    expect(screen.getByText("Software guide disappoints")).toBeTruthy();
  });

  it("opens the name for free, and offers Track and Ask", async () => {
    responses["/api/news"] = { items: [row("Chipmaker lifts outlook", "constructive")] };
    const app = renderPane();
    fireEvent.click(await screen.findByRole("button", { name: /^Chipmaker lifts outlook/ }));
    expect(app.openName).toHaveBeenCalledWith("TSM", "Equity / Stock");
    expect(app.openAnalyze).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Track TSM" }));
    await waitFor(() => expect(app.trackSymbol).toHaveBeenCalledWith("TSM", "Equity / Stock"));

    fireEvent.click(screen.getByRole("button", { name: "Ask Bacon about this headline" }));
    expect(app.openChat).toHaveBeenCalledWith(expect.objectContaining({ kind: "news", headline: "Chipmaker lifts outlook", ticker: "TSM" }));
  });

  it("shows a provider code by name but opens it by symbol", async () => {
    responses["/api/news"] = { items: [row("Copper output cut", "constructive", "HG=F", "Commodity")] };
    const app = renderPane();
    fireEvent.click(await screen.findByRole("button", { name: /^Copper output cut/ }));
    expect(app.openName).toHaveBeenCalledWith("HG=F", "Commodity");
    expect(screen.getByRole("button", { name: "Track Copper" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("HG=F");
  });

  it("has an empty state whose action pulls a fresh batch and states its cost", async () => {
    responses["/api/news"] = { items: [] };
    renderPane();
    const get = await screen.findByRole("button", { name: "Get headlines" });
    expect(screen.getByText(/Uses 1 refresh\. 5 left this month\./)).toBeTruthy();
    fireEvent.click(get);

    expect(await screen.findByText("Fresh one")).toBeTruthy();
    expect(screen.getByText("Scanned the wires.")).toBeTruthy();
    const call = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) => c[0] === "/api/news");
    expect(JSON.parse((call![1] as { body: string }).body)).toEqual({ source: "All", focus: "" });
  });

  it("offers no button to spend a refresh that isn't there", async () => {
    responses["/api/news"] = { items: [row("Chipmaker lifts outlook", "constructive")] };
    renderPane(fakeApp({ remaining: () => 0 }));
    await screen.findByText("Chipmaker lifts outlook");
    expect(screen.queryByRole("button", { name: /Get new headlines/ })).toBeNull();
    expect(screen.getByText(/No refreshes left this month/)).toBeTruthy();
  });

  it("shows a failed refresh inline with a retry", async () => {
    responses["/api/news"] = { items: [row("Chipmaker lifts outlook", "constructive")] };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Couldn't reach the news sources. Try again.", code: "upstream_failed" }), { status: 502 })));
    renderPane();
    await screen.findByText("Chipmaker lifts outlook");
    fireEvent.click(screen.getByRole("button", { name: "Get new headlines (uses 1 refresh)" }));
    expect(await screen.findByText(/Couldn’t get new headlines/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    // The cached batch stays on screen.
    expect(screen.getByText("Chipmaker lifts outlook")).toBeTruthy();
  });
});
