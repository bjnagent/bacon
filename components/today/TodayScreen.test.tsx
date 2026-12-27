// @vitest-environment jsdom
// The Today screen put together: which brief it shows, how it is labelled, and
// that nothing which costs a brief happens before its cost has been said.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AppCtx, type AppApi } from "@/components/app/AppContext";
import TodayScreen from "@/components/screens/TodayScreen";
import { Toaster, toast } from "@/components/ui";
import { apiStream, ApiError } from "@/lib/client/api";
import { openPaywall } from "@/lib/client/paywall";
import type { DailyBrief, Idea } from "@/lib/marketTypes";
import { emptyBrief } from "@/lib/briefView";

const answers: Record<string, unknown> = {};
const setBrief = vi.hoisted(() => vi.fn());
const market = vi.hoisted(() => ({ data: null as unknown, loading: false, error: null as unknown, refresh: vi.fn(async () => {}) }));
vi.mock("@/lib/client/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/client/api")>()),
  apiStream: vi.fn(() => new Promise<string>(() => {})),
  useApi: (url: string | null) => ({ data: (url && answers[url]) ?? null, error: null, loading: false, refresh: async () => {}, setData: setBrief }),
}));
vi.mock("@/lib/client/market", () => ({ useSeries: () => ({ get: () => null, loading: false }), useMarket: () => market, refreshSeries: () => {} }));
vi.mock("@/lib/client/paywall", () => ({ openPaywall: vi.fn() }));
vi.mock("@/lib/track", () => ({ track: vi.fn() }));
vi.mock("@/lib/native", () => ({ haptic: () => {}, share: async () => false }));

const idea: Idea = {
  id: "a", name: "Frontline", symbol: "FRO", ticker: "FRO", cls: "Equity / Stock", horizon: "3 months", verb: "Accumulate", hook: "longer routes",
  thesis: "Ships are going the long way round.", signals: [], target: "", confirm: "Rates hold.", kill: "The route reopens.", status: "new", firstFlagged: "2026-12-22", run: 1,
};
const brief = (): DailyBrief => ({ ...emptyBrief(), id: "1", headline: "Shipping got tighter", generatedAt: new Date().toISOString(), items: [idea] });
const navigate = vi.fn();

function mount({ left = 4 as number | null, paid = true, loaded = true, over = {} as Partial<AppApi> } = {}) {
  const app = {
    route: { tab: "today" }, navigate, can: () => paid, remaining: () => left, refreshMe: async () => {}, isTracked: () => false,
    watchlist: [], watchlistLoaded: true, me: loaded ? { plan: { plan: paid ? "pro" : "free", resetsAt: "2027-01-01T00:00:00Z" } } : null,
    ...over,
  } as unknown as AppApi;
  render(<AppCtx.Provider value={app}><TodayScreen active /></AppCtx.Provider>);
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  answers["/api/news"] = { items: [] };
  market.error = null;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); for (const k of Object.keys(answers)) delete answers[k]; });

describe("Today", () => {
  it("shows a member with no brief of their own the shared one, says so, and offers theirs with its cost", async () => {
    answers["/api/brief"] = { brief: brief(), house: true };
    mount();
    expect(screen.getByRole("heading", { level: 1, name: "Shipping got tighter" })).toBeTruthy();
    expect(screen.getByText(/This is the shared brief, the same for everyone/)).toBeTruthy();
    expect(screen.getByText(/Uses 1 of the 4 new briefs you have left this month/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/made-up|free plan/);
    expect(apiStream).not.toHaveBeenCalled();
    press("Write my own");
    await waitFor(() => expect(apiStream).toHaveBeenCalledTimes(1));
  });

  it("says so where it can be seen when the writing fails, and keeps the brief it had", async () => {
    answers["/api/brief"] = { brief: brief(), house: true };
    vi.mocked(apiStream).mockRejectedValueOnce(new Error("Couldn't gather today's signals. Try again."));
    const said = vi.spyOn(toast, "error");
    mount();
    press("Write my own");
    expect(await screen.findByText(/Couldn't gather today's signals/)).toBeTruthy();
    expect(said).toHaveBeenCalledWith("Couldn’t write the brief");
    expect(screen.getByRole("heading", { level: 1, name: "Shipping got tighter" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Write my own" })).toBeTruthy();
  });

  describe("when the connection drops while a brief is being written", () => {
    const drop = () => vi.mocked(apiStream).mockRejectedValueOnce(new ApiError(0, { error: "The connection dropped before this finished.", code: "offline" }));
    const onServer = (b: DailyBrief, house = false) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ brief: b, house }))));

    it("shows the brief if it was saved all the same", async () => {
      answers["/api/brief"] = { brief: brief(), house: true };
      drop(); onServer({ ...brief(), id: "2", generatedAt: "2099-01-01T00:00:00Z" });
      const said = vi.spyOn(toast, "error");
      mount();
      press("Write my own");
      await waitFor(() => expect(setBrief).toHaveBeenCalledWith(expect.objectContaining({ brief: expect.objectContaining({ id: "2" }) })));
      expect(screen.queryByText(/Couldn’t write the brief/)).toBeNull();
      expect(said).not.toHaveBeenCalled();
    });

    it("says it failed if the brief is still the old one", async () => {
      const old = brief();
      answers["/api/brief"] = { brief: old, house: false };
      drop(); onServer(old);
      mount();
      press("Write a new brief");
      press("Write it");
      expect(await screen.findByText(/The connection dropped before this finished/)).toBeTruthy();
      expect(setBrief).not.toHaveBeenCalled();
    });
  });

  it("keeps the markets' and your names' places when they don't load, with another try", () => {
    answers["/api/brief"] = { brief: brief(), house: false };
    market.error = new ApiError(500, { error: "down" });
    const refreshWatchlist = vi.fn(async () => {});
    mount({ over: { watchlistError: true, refreshWatchlist } });
    fireEvent.click(within(screen.getByText("Couldn’t load the markets.").parentElement!).getByRole("button", { name: "Try again" }));
    expect(market.refresh).toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("region", { name: "Following" })).getByRole("button", { name: "Try again" }));
    expect(refreshWatchlist).toHaveBeenCalled();
  });

  it("offers Undo for a name unfollowed from an idea", async () => {
    answers["/api/brief"] = { brief: brief(), house: false };
    const untrackSymbol = vi.fn(async () => true);
    render(<Toaster />);
    mount({ over: { isTracked: () => true, untrackSymbol } });
    fireEvent.click(screen.getAllByRole("button", { name: /^Following/ })[0]);
    expect(await screen.findByText("Stopped following Frontline")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(untrackSymbol).toHaveBeenCalledWith("FRO", "Equity / Stock");
  });

  it("keeps the example for when there is no shared brief either", () => {
    answers["/api/brief"] = { brief: emptyBrief(), house: false };
    mount();
    expect(screen.getByText(/made-up companies/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Write my brief" })).toBeTruthy();
    expect(screen.getByText(/Uses 1 of the 4 new briefs/)).toBeTruthy();
  });

  it("asks before writing over a brief, and does nothing on Not now", async () => {
    answers["/api/brief"] = { brief: brief(), house: false };
    mount({ left: 3 });
    press("Write a new brief");
    const dialog = screen.getByRole("dialog", { name: "Write a new brief?" });
    expect(dialog.textContent).toMatch(/replaces the one you have now.*Uses 1 of the 3 new briefs you have left this month/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(apiStream).not.toHaveBeenCalled();
    press("Write a new brief");
    press("Write it");
    await waitFor(() => expect(apiStream).toHaveBeenCalledTimes(1));
  });

  it("goes straight to the plans when the month's briefs are used up", () => {
    answers["/api/brief"] = { brief: brief(), house: false };
    mount({ left: 0 });
    press("Write a new brief");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(openPaywall).toHaveBeenCalledWith(expect.objectContaining({ reason: "limit", meter: "sweep", suggested: "desk" }));
  });

  it("leads a free member to a plan, not to a brief they can't write", () => {
    answers["/api/brief"] = { brief: brief(), house: true };
    mount({ paid: false, left: 0 });
    expect(screen.queryByRole("button", { name: "Write my own" })).toBeNull();
    expect(screen.getByText(/Everyone on the free plan gets this brief/)).toBeTruthy();
  });

  it("labels the shared brief, and offers nothing yet, until the plan is known", () => {
    answers["/api/brief"] = { brief: brief(), house: true };
    mount({ loaded: false, left: null }); // `can` answers yes to everything until then
    expect(screen.getByText("This is the shared brief, the same for everyone.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Write my own" })).toBeNull();
  });

  it("gives headlines a door before there are any", () => {
    answers["/api/brief"] = { brief: brief(), house: false };
    mount();
    fireEvent.click(within(screen.getByRole("region", { name: "Headlines" })).getByRole("button", { name: "Get some" }));
    expect(navigate).toHaveBeenCalledWith("/news");
  });
});
