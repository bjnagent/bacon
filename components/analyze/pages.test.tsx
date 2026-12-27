// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { __resetSeriesStore } from "@/lib/client/market";
import { invalidate } from "@/lib/clientCache";
import type { AnalyzeRequest } from "@/components/app/AppContext";
import AnalyzeScreen from "@/components/screens/AnalyzeScreen";

const h = vi.hoisted(() => ({ app: {} as Record<string, unknown>, paywall: vi.fn() }));
vi.mock("@/components/app/AppContext", () => ({ useApp: () => h.app }));
vi.mock("@/lib/client/paywall", () => ({ openPaywall: h.paywall }));
vi.mock("@/lib/track", () => ({ track: vi.fn() }));

// Illustrative figures only.
const points = Array.from({ length: 30 }, (_, i) => ({ d: new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10), c: 20 + i / 10 }));
const price = (symbol: string, label = symbol, kind = "equity") => ({
  symbol, priced: symbol, label, kind, unit: "$", decimals: 2, points, last: 22.9, change: 0.1, changePct: 0.4, asOf: points[29].d, live: false, source: "test", usual: null,
});
const idea = {
  id: "i1", name: "Frontline", symbol: "FRO", ticker: "FRO", cls: "Equity / Stock", horizon: "3 months", verb: "Accumulate", hook: "longer routes",
  thesis: "Ships are going the long way round.", signals: ["Rates up"], target: "", confirm: "rates hold.", kill: "The route reopens.", status: "new", firstFlagged: "2026-12-19", run: 1,
};
const call = { id: "c1", instrument: "FRO", action: "buy", source: "desk", conviction: null, targetText: null, calledAt: "2026-11-23", horizonDate: "2026-12-10", actualPct: 11.1, benchPct: 2.8, hit: true, settled: true, gradedSymbol: "FRO" };
const run = { id: "a1", symbol: "MSFT", query: "MSFT", asset_class: "Equity / Stock", created_at: "2026-12-10T10:00:00Z", shared_from: null, lean: "constructive", call: "Hold" };
const BODY = "===SUMMARY===\nThe short of it.\n===FUNDAMENTAL===\n[Constructive] Cash is strong.\n===RISK===\n[Cautious] Rates can halve.\n===VERDICT===\nBuy · conviction 4/5\nWrong if: rates halve\n===BOTTOMLINE===\nOwn it.";
const meta = (over = {}) => ({ id: "11111111-1111-4111-8111-111111111111", symbol: "FRO", query: "FRO", assetClass: "Equity / Stock", generatedAt: new Date().toISOString(), cache: "miss", shared: false, verified: true, resolved: "FRO", gaps: [], ...over });

let posts: { url: string; body: Record<string, unknown> }[];
let stored: unknown;
let watched: Record<string, unknown>[];
let analyze: () => Response;
/** Routes that answer with a server error. */
let broken: string[];

function setApp(symbol: string | null, over: Record<string, unknown> = {}) {
  const left = (over.left as number | undefined) ?? 7;
  h.app = {
    route: { tab: "analyze", symbol: symbol ?? undefined }, navigate: vi.fn(), openName: vi.fn(), openChat: vi.fn(), openSearch: vi.fn(),
    analyzeRequest: null as AnalyzeRequest | null, me: { plan: { plan: "pro", resetsAt: "2027-01-01T00:00:00Z" }, limits: { analysis: 25 } },
    refreshMe: vi.fn(async () => {}), can: (f: string) => f === "debate" || f === "personas", remaining: (m: string) => (m === "analysis" ? left : 4),
    watchlist: [], watchlistLoaded: true, isTracked: () => false, trackSymbol: vi.fn(async () => true), untrackSymbol: vi.fn(async () => true), ...over,
  };
  return h.app as { openName: ReturnType<typeof vi.fn>; refreshMe: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn>; openChat: ReturnType<typeof vi.fn> };
}

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  posts = []; stored = null; watched = []; broken = [];
  analyze = () => new Response(`@@bacon-meta ${JSON.stringify(meta())}\n${BODY}`, { status: 200 });
  __resetSeriesStore(); invalidate("");
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST") {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return url.includes("/api/analyze") ? analyze() : json({ debate: { SYNTHESIS: "The bulls win, narrowly." } });
    }
    if (broken.some((b) => url.includes(b))) return json({ error: "Something went wrong on our side." }, 500);
    if (url.includes("/api/lookup")) {
      const q = new URL(url, "http://x").searchParams.get("q")!;
      return json({ q, matches: ["nke", "nike"].includes(q) ? [{ symbol: "NKE", name: "Nike" }] : [] });
    }
    if (url.includes("/api/series")) {
      const have: Record<string, unknown> = { FRO: price("FRO"), MSFT: price("MSFT"), SPY: price("SPY", "S&P 500 fund", "etf"), "HG=F": price("HG=F", "Copper", "commodity") };
      const want = new URL(url, "http://x").searchParams.get("symbols")!.split(",");
      if (!want.some((s) => /^[A-Z0-9.^=/ -]+$/.test(s))) return json({ error: "No valid symbols in the request.", code: "bad_request" }, 400);
      return json({ series: Object.fromEntries(want.map((s) => [s, have[s] ?? null])) });
    }
    if (url.includes("/api/brief")) return json({ brief: { id: "b", briefDate: "2026-12-19", generatedAt: "2026-12-19T06:00:00Z", headline: "", read: "", caveat: "", items: [idea], changes: null }, house: false });
    if (url.includes("/api/calibration")) return json({ calls: [call] });
    if (url.includes("/api/analyses?")) return json({ analysis: await stored });
    if (url.includes("/api/watchlist")) return json({ items: watched });
    if (url.includes("/api/analyses/")) return json({ analysis: { meta: meta({ id: "a1", symbol: "MSFT", query: "MSFT", cache: "own" }), content: BODY, extras: {} } });
    if (url.includes("/api/analyses")) return json({ items: [run] });
    if (url.includes("/api/market")) return json({ clock: { today: "2026-12-20", lastSession: points[29].d, isOpen: false, closeLabel: "Friday’s close" }, tape: [] });
    return json({ items: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); h.paywall.mockReset(); });

const runButton = () => screen.findByRole("button", { name: "Get the report" });

describe("a name's page", () => {
  it("shows the price, what Bacon says and its past calls without running anything", async () => {
    setApp("FRO");
    render(<AnalyzeScreen active />);
    expect(await screen.findByRole("heading", { level: 1, name: /Frontline/ })).toBeTruthy();
    expect(await screen.findByText("$22.90")).toBeTruthy();
    expect(screen.getByText("Accumulate").closest("section")?.textContent).toContain("Ships are going the long way round.");
    const table = await screen.findByRole("table");
    expect(table.textContent).toContain("+11.1%");
    expect(within(table).getByText("Right")).toBeTruthy();
    await runButton();
    expect(posts).toEqual([]);
  });

  it("is titled by name for a commodity, and prints no provider code", async () => {
    setApp("HG=F");
    const { container } = render(<AnalyzeScreen active />);
    expect(await screen.findByRole("heading", { level: 1, name: "Copper" })).toBeTruthy();
    await runButton();
    expect(container.textContent).not.toContain("HG=F");
    expect(screen.queryByText("Calls on this name")).toBeNull();
  });

  it("gives something people say but nobody lists no figure, and still offers a report", async () => {
    setApp("STRIPE");
    render(<AnalyzeScreen active />);
    expect(await screen.findByRole("heading", { name: "No price for STRIPE" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "What does the evidence say about STRIPE?" })).toBeTruthy();
    await runButton();
    expect(document.body.textContent).not.toMatch(/\$\d|\d%/);
  });

  it.each(["ADMIN", "🍕", "ZZZZQQ"])("can’t find %s, and offers a search instead of a report", async (symbol) => {
    setApp(symbol);
    render(<AnalyzeScreen active />);
    expect(screen.queryByRole("button", { name: "Get the report" })).toBeNull();
    expect(await screen.findByRole("heading", { level: 1, name: "We can’t find that name" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Company, ticker, coin/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /report|Follow/ })).toBeNull();
  });

  it("offers the company a near miss was meant for", async () => {
    const app = setApp("NIKE");
    render(<AnalyzeScreen active />);
    fireEvent.click(await screen.findByRole("button", { name: "Nike" }));
    expect(app.openName).toHaveBeenCalledWith("NKE", "Equity / Stock");
  });

  it("says a price didn’t load, not that there is none, and tries again", async () => {
    broken = ["/api/series"];
    setApp("FRO");
    render(<AnalyzeScreen active />);
    const failed = await screen.findByRole("heading", { name: "Couldn’t load the price" });
    expect(screen.queryByText(/No price for/)).toBeNull();
    broken = [];
    fireEvent.click(within(failed.parentElement!).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("$22.90")).toBeTruthy();
  });

  it("doesn’t say nothing is written when what was written didn’t load", async () => {
    broken = ["/api/brief", "/api/calibration"];
    setApp("FRO");
    render(<AnalyzeScreen active />);
    const failed = await screen.findByText(/Couldn’t load everything Bacon has said about FRO/);
    expect(screen.queryByText(/hasn’t written about/)).toBeNull();
    broken = [];
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Ships are going the long way round/)).toBeTruthy();
  });

  it("runs once, when asked, from the button", async () => {
    const app = setApp("FRO");
    render(<AnalyzeScreen active />);
    fireEvent.click(await runButton());
    expect(await screen.findByRole("heading", { name: "Buy, with high conviction" })).toBeTruthy();
    expect(posts).toEqual([{ url: "/api/analyze", body: { asset: "FRO", assetClass: "Equity / Stock", force: false } }]);
    await waitFor(() => expect(app.refreshMe).toHaveBeenCalled());
  });

  it("stops saying nothing is written once a report is on the page", async () => {
    setApp("NKE");
    const view = render(<AnalyzeScreen active />);
    expect(await screen.findByText(/hasn’t written about/)).toBeTruthy();
    fireEvent.click(await runButton());
    expect(await screen.findByRole("heading", { name: "Buy, with high conviction" })).toBeTruthy();
    expect(screen.queryByText(/hasn’t written about/)).toBeNull();
    view.unmount();
    stored = { meta: meta({ symbol: "NKE", query: "NKE", cache: "own" }), content: BODY, extras: {} };
    setApp("NKE"); invalidate("");
    render(<AnalyzeScreen active />);
    expect(await screen.findByRole("heading", { name: "Buy, with high conviction" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "What Bacon says" })).toBeNull();
  });

  it("doesn’t say nothing is written above a member’s older report", async () => {
    setApp("MSFT");
    render(<AnalyzeScreen active />);
    expect(await screen.findByText(/Your last one, /)).toBeTruthy();
    expect(screen.queryByText(/hasn’t written about/)).toBeNull();
  });

  it("shows the last check on a followed name without waiting for the report lookup", async () => {
    stored = new Promise(() => {});
    watched = [{ symbol: "MSFT", asset_class: "Equity / Stock", lean: "constructive", lean_reason: "Cloud orders keep growing" }];
    setApp("MSFT", { watchlist: watched });
    render(<AnalyzeScreen active />);
    expect(await screen.findByText(/Cloud orders keep growing/)).toBeTruthy();
  });

  it("says what a run costs", async () => {
    setApp("FRO");
    render(<AnalyzeScreen active />);
    await runButton();
    expect(screen.getByText("7 left this month")).toBeTruthy();
  });

  it("over the allowance, leads to an upgrade and still lets a free shared one open", async () => {
    setApp("FRO", { left: 0 });
    render(<AnalyzeScreen active />);
    fireEvent.click(await screen.findByRole("button", { name: "Upgrade for more" }));
    expect(h.paywall).toHaveBeenCalledWith(expect.objectContaining({ reason: "limit", meter: "analysis" }));
    expect(posts).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Check for one" }));
    await waitFor(() => expect(posts).toHaveLength(1));
  });

  it("asks for a fresh run only through Run again, and not when none are left", async () => {
    stored = { meta: meta({ cache: "own" }), content: BODY, extras: {} };
    setApp("FRO");
    const view = render(<AnalyzeScreen active />);
    fireEvent.click(await screen.findByRole("button", { name: "Run again" }));
    await waitFor(() => expect(posts[0]?.body).toMatchObject({ asset: "FRO", force: true }));
    view.unmount(); posts = []; setApp("FRO", { left: 0 });
    render(<AnalyzeScreen active />);
    fireEvent.click(await screen.findByRole("button", { name: "Run again" }));
    expect(h.paywall).toHaveBeenCalled();
    expect(posts).toEqual([]);
  });

  it("keeps what arrived when a run breaks off, and offers another go", async () => {
    setApp("FRO");
    analyze = () => new Response(`@@bacon-meta ${JSON.stringify(meta())}\n${BODY.split("===RISK===")[0]}\n\n[error: upstream]`, { status: 200 });
    render(<AnalyzeScreen active />);
    fireEvent.click(await runButton());
    expect(await screen.findByText(/What arrived before it stopped is below/)).toBeTruthy();
    expect(screen.getByText("The short of it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(posts).toHaveLength(2));
  });

  it("leads to the plans when the server refuses a run", async () => {
    setApp("FRO");
    analyze = () => json({ error: "You've used all 25 full reports this month.", code: "upgrade_required", reason: "limit", meter: "analysis" }, 402);
    render(<AnalyzeScreen active />);
    fireEvent.click(await runButton());
    fireEvent.click(await screen.findByRole("button", { name: "See plans" }));
    expect(h.paywall).toHaveBeenCalled();
  });

  it("asks a harder question once, then keeps the answer", async () => {
    stored = { meta: meta({ cache: "own" }), content: BODY, extras: {} };
    setApp("FRO");
    render(<AnalyzeScreen active />);
    const row = await screen.findByRole("button", { name: /better argument/ });
    fireEvent.click(row);
    expect(await screen.findByText("The bulls win, narrowly.")).toBeTruthy();
    fireEvent.click(row); fireEvent.click(row);
    expect(await screen.findByText("The bulls win, narrowly.")).toBeTruthy();
    expect(posts.map((p) => p.url)).toEqual(["/api/debate"]);
    expect(posts[0].body).toMatchObject({ asset: "FRO", analysisId: "11111111-1111-4111-8111-111111111111" });
  });

  it("asks it about the listing the report is on, not the words typed to find it", async () => {
    stored = { meta: meta({ cache: "own", query: "FRO, should I buy it?" }), content: BODY, extras: {} };
    setApp("FRO");
    render(<AnalyzeScreen active />);
    fireEvent.click(await screen.findByRole("button", { name: /better argument/ }));
    expect(await screen.findByText("The bulls win, narrowly.")).toBeTruthy();
    expect(posts[0].body).toMatchObject({ asset: "FRO" });
  });

  it("offers an older run of the same name, free", async () => {
    setApp("MSFT");
    render(<AnalyzeScreen active />);
    fireEvent.click(await screen.findByRole("button", { name: /Your last one, Dec 10: Hold/ }));
    expect(await screen.findByRole("heading", { name: "Buy, with high conviction" })).toBeTruthy();
    expect(posts).toEqual([]);
  });
});

describe("look up", () => {
  const field = () => screen.getByRole("combobox", { name: /Company, ticker, coin/ });

  it("opens what's typed on Enter, for free", async () => {
    const app = setApp(null);
    render(<AnalyzeScreen active />);
    fireEvent.change(field(), { target: { value: "msft" } });
    fireEvent.submit(field().closest("form")!);
    expect(app.openName).toHaveBeenCalledWith("MSFT", "Equity / Stock");
    expect((field() as HTMLInputElement).value).toBe("");
    expect(posts).toEqual([]);
  });

  it("asks which one only when the letters mean two things, and the arrows choose", async () => {
    const app = setApp(null);
    render(<AnalyzeScreen active />);
    fireEvent.change(field(), { target: { value: "ng" } });
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(field().getAttribute("aria-activedescendant")).toBe(options[1].id);
    fireEvent.submit(field().closest("form")!);
    expect(app.openName).toHaveBeenCalledWith("NG=F", "Commodity");
  });

  it("clears on Escape", () => {
    setApp(null);
    render(<AnalyzeScreen active />);
    fireEvent.change(field(), { target: { value: "msft" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect((field() as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("lists what you've run and what's in the brief, with prices", async () => {
    const app = setApp(null);
    render(<AnalyzeScreen active />);
    const mine = await screen.findByRole("button", { name: /MSFT/ });
    expect(mine.textContent).toContain("Hold");
    await waitFor(() => expect(mine.textContent).toContain("$22.90"));
    fireEvent.click(await screen.findByRole("button", { name: /Frontline/ }));
    expect(app.openName).toHaveBeenLastCalledWith("FRO", "Equity / Stock");
  });
});

describe("the screen", () => {
  it("keeps a run going while the member looks at another tab", async () => {
    setApp("FRO");
    let push!: (s: string) => void, end!: () => void;
    analyze = () => new Response(new ReadableStream({ start(c) { const e = new TextEncoder(); push = (s) => c.enqueue(e.encode(s)); end = () => c.close(); } }), { status: 200 });
    const view = render(<AnalyzeScreen active />);
    fireEvent.click(await runButton());
    await waitFor(() => expect(posts).toHaveLength(1));
    push(`@@bacon-meta ${JSON.stringify(meta())}\n===SUMMARY===\nThe short of it.\n===FUNDAMENTAL===\n[Constr`);
    expect(await screen.findByRole("heading", { name: "Writing: the business" })).toBeTruthy();
    h.app = { ...h.app, route: { tab: "today" } };
    view.rerender(<AnalyzeScreen active={false} />);
    push(BODY.slice(BODY.indexOf("[Constr") + 7)); end();
    expect(await screen.findByText("Buy, with high conviction")).toBeTruthy();
    expect(posts).toHaveLength(1);
  });
});
