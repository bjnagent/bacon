// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { DailyBrief, Idea, MarketResponse, PriceSeries } from "@/lib/marketTypes";
import Ideas from "./Ideas";
import Hero from "./Hero";
import { SAMPLE_IDEAS } from "./sampleBrief";

vi.mock("@/lib/track", () => ({ track: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const idea = (over: Partial<Idea>): Idea => ({
  id: "a", name: "Frontline", symbol: "FRO", ticker: "FRO", cls: "Equity / Stock", horizon: "3 months", verb: "Accumulate", hook: "longer routes",
  thesis: "Ships are going the long way round.", signals: ["Rates up"], target: "", confirm: "Rates hold.", kill: "The route reopens.", status: "new", firstFlagged: "2026-12-22", run: 1, ...over,
});
const priced = (symbol: string, closes: number[], over: Partial<PriceSeries> = {}): PriceSeries => ({
  symbol, priced: symbol, label: symbol, kind: "equity", unit: "$", decimals: 2, points: closes.map((c, i) => ({ d: `2026-12-${17 + i}`, c })),
  last: closes[closes.length - 1], change: 0, changePct: 1.5, asOf: "2026-12-21", live: false, source: "t", usual: null, ...over,
});
const items = [idea({}), idea({ id: "b", name: "Cameco", symbol: "CCJ", ticker: "CCJ", thesis: "Utilities are signing.", status: "standing", firstFlagged: "2026-12-17", run: 4 })];
const get = (s: string | null) => (s === "CCJ" ? priced("CCJ", [100, 105, 110]) : null);
const actions = { onOpen: vi.fn(), onTrack: vi.fn(), onAsk: vi.fn(), onShare: vi.fn(), isTracked: (o: Idea) => o.id === "b" };
const view = (selected: string | null, onSelect = vi.fn()) => <Ideas items={items} get={get} clock={null} selected={selected} onSelect={onSelect} actions={actions} />;

const card = (name: string) => screen.getByRole("heading", { level: 3, name }).closest("article")!;

describe("Ideas", () => {
  it("shows each idea as a card with its call, its reason and what would prove it wrong", () => {
    render(view(null));
    const c = card("Frontline");
    expect(within(c).getByText("Accumulate")).toBeTruthy();
    expect(c.textContent).toContain("Ships are going the long way round.");
    expect(c.textContent).toContain("Wrong if: The route reopens.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the one that was tapped, and steps between ideas in place", () => {
    const onSelect = vi.fn();
    const { rerender } = render(view(null, onSelect));
    fireEvent.click(screen.getByRole("button", { name: "Cameco" }));
    expect(onSelect).toHaveBeenCalledWith("b");
    rerender(view("b", onSelect));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("2 of 2")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Next idea" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Previous idea" }));
    expect(onSelect).toHaveBeenLastCalledWith("a");
  });

  it("shows no price at all when there isn't one, rather than a dash that looks like zero", () => {
    render(view(null));
    expect(card("Frontline").textContent).not.toMatch(/\$|%|—/);
    expect(card("Cameco").textContent).toContain("$110.00");
  });

  it("states a standing idea's move with the price it is measured from", () => {
    render(view("b"));
    expect(screen.getByRole("dialog").textContent).toContain("Flagged Dec 17 at $100.00, +10.0% since.");
  });

  it("follows from the card, and says which ones already are", () => {
    render(view(null));
    fireEvent.click(screen.getByRole("button", { name: "Follow Frontline" }));
    expect(actions.onTrack).toHaveBeenCalledWith(items[0]);
    expect(screen.getByRole("button", { name: "Following Cameco" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("gives the example no actions and no price, on the card or opened", () => {
    render(<Ideas items={SAMPLE_IDEAS} get={() => null} clock={null} selected={SAMPLE_IDEAS[0].id} onSelect={() => {}} tag="Example" />);
    expect(screen.queryByRole("button", { name: /Follow|See more|Ask|Share/ })).toBeNull();
    expect(screen.getAllByText("Example").length).toBeGreaterThanOrEqual(SAMPLE_IDEAS.length);
    expect(document.body.textContent).not.toMatch(/\$|%/);
  });
});

describe("the example brief", () => {
  it("never names a security, a call, a target or a figure", () => {
    for (const o of SAMPLE_IDEAS) {
      expect([o.symbol, o.ticker, o.verb, o.target]).toEqual([null, "", "", ""]);
      expect(`${o.name} ${o.hook} ${o.thesis} ${o.signals.join(" ")} ${o.confirm} ${o.kill}`).not.toMatch(/\d|%|\$/);
    }
  });
});

describe("Hero", () => {
  const brief = (over: Partial<DailyBrief> = {}): DailyBrief => ({
    id: "1", briefDate: "2026-12-22", generatedAt: null, headline: "Shipping got tighter", read: "Rates rose.", caveat: null, items,
    changes: { since: "2026-12-21", newCount: 1, standingCount: 1, dropped: [], killed: [] }, ...over,
  });
  const now = new Date("2026-12-22T09:00:00").getTime();
  const stocks = { key: "spx", label: "S&P 500", symbol: "^GSPC", last: 6948, change: 0.8, changeUnit: "%", spark: [1, 2] };
  const market = { clock: null, tape: [stocks] } as unknown as MarketResponse;
  const hero = (b: DailyBrief | null, writing: string | null = null, onIdea = vi.fn(), m: MarketResponse | null = null) => (
    <Hero brief={b} market={m} now={now} writing={writing} onIdea={onIdea} onName={() => {}} />
  );
  const title = () => screen.getByRole("heading", { level: 1 }).textContent;

  it("leads with the day's read and what is new", () => {
    render(hero(brief(), null, undefined, market));
    expect(title()).toBe("Shipping got tighter");
    expect(screen.getByText("Rates rose.")).toBeTruthy();
    expect(screen.getByText("1 new idea, 1 still standing")).toBeTruthy();
  });

  it("puts the market's own figures first when the written headline runs to a paragraph, and keeps the sentence", () => {
    const long = "Today is a geopolitical oil squeeze layered on a five percent long-end yield with the chip bill on its way to law";
    render(hero(brief({ headline: long }), null, undefined, market));
    expect(title()).toBe("Stocks rose 0.8%.");
    expect(document.body.textContent).toContain(`${long}. Rates rose.`);
  });

  it("puts an idea that has gone wrong first, and opens it", () => {
    const onIdea = vi.fn();
    render(hero(brief({ changes: { since: "2026-12-21", newCount: 0, standingCount: 2, dropped: [], killed: [{ ticker: "CCJ", symbol: "CCJ", why: "w" }] } }), null, onIdea));
    const first = screen.getAllByRole("listitem")[0];
    expect(first.textContent).toContain("CCJ looks wrong now");
    fireEvent.click(within(first).getByRole("button"));
    expect(onIdea).toHaveBeenCalledWith(items[1]);
  });

  it("says when the brief was written once the reader's day has moved on", () => {
    render(hero(brief({ generatedAt: new Date("2026-12-21T21:02:00").toISOString() })));
    expect(document.body.textContent).toMatch(/Written yesterday at 9:02/);
  });

  it("does not claim to be writing a brief it is only fetching", () => {
    render(<Hero brief={null} market={null} now={now} loading onIdea={() => {}} onName={() => {}} />);
    expect(title()).toBe("Today");
    expect(document.body.textContent).not.toMatch(/writing/i);
    expect(screen.getByRole("status").textContent).toBe("Getting your brief");
  });

  it("still has a heading while a brief is being written, and announces progress", () => {
    render(hero(null, "Reading the movers"));
    expect(title()).toBe("Writing today’s brief");
    expect(screen.getByRole("status").textContent).toContain("Reading the movers");
  });
});
