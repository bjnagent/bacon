// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { DailyBrief, Idea, PriceSeries } from "@/lib/marketTypes";
import Ideas from "./Ideas";
import Lead from "./Lead";
import { SAMPLE_IDEAS } from "./sampleBrief";

vi.mock("@/lib/track", () => ({ track: vi.fn() }));

let wide = true;
beforeEach(() => {
  wide = true;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: wide, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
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
const actions = { onOpen: vi.fn(), onTrack: vi.fn(), onAsk: vi.fn(), onShare: vi.fn(), isTracked: () => false };
const view = (selected: string | null, onSelect = vi.fn()) => <Ideas items={items} get={get} clock={null} selected={selected} onSelect={onSelect} actions={actions} />;

describe("Ideas", () => {
  it("opens the first idea in the reading pane on a wide screen, without stealing focus into a dialog", () => {
    render(view(null));
    expect(screen.getByRole("article", { name: "Frontline" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens nothing on a phone until asked, then steps between ideas in place", () => {
    wide = false;
    const onSelect = vi.fn();
    const { rerender } = render(view(null, onSelect));
    expect(screen.queryByRole("article")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Cameco/ }));
    expect(onSelect).toHaveBeenCalledWith("b");
    rerender(view("b", onSelect));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Idea 2 of 2")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: /Next/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: /Previous/ }));
    expect(onSelect).toHaveBeenLastCalledWith("a");
  });

  it("shows no price at all when there isn't one, rather than a dash that looks like zero", () => {
    render(view("a"));
    const row = screen.getByRole("button", { name: /Frontline/ });
    expect(row.textContent).not.toMatch(/\$|%|—/);
  });

  it("states a standing idea's move with the price it is measured from", () => {
    render(view("b"));
    expect(screen.getByRole("article").textContent).toContain("Flagged Dec 17 at $100.00, +10.0% since.");
  });

  it("gives the example no actions and no price", () => {
    render(<Ideas items={SAMPLE_IDEAS} get={() => null} clock={null} selected={null} onSelect={() => {}} inert tag="Example" />);
    expect(screen.queryByRole("button", { name: /Track|Open/ })).toBeNull();
    expect(screen.getAllByText("Example")).toHaveLength(SAMPLE_IDEAS.length);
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

describe("Lead", () => {
  const brief = (over: Partial<DailyBrief> = {}): DailyBrief => ({
    id: "1", briefDate: "2026-12-22", generatedAt: null, headline: "Shipping got tighter", read: "Rates rose.", caveat: null, items,
    changes: { since: "2026-12-21", newCount: 1, standingCount: 1, dropped: [{ name: "GE Vernova", ticker: "GEV", symbol: "GEV", verb: "Buy", firstFlagged: "2026-12-01" }], killed: [] }, ...over,
  });
  const names = [{ id: "1", symbol: "CCJ", asset_class: "Equity / Stock" }, { id: "2", symbol: "MSFT", asset_class: "Equity / Stock" }] as never;
  const now = new Date("2026-12-22T09:00:00").getTime();
  const both = (s: string | null) => (s === "CCJ" ? priced("CCJ", [100, 110], { changePct: 9 }) : s === "MSFT" ? priced("MSFT", [100, 99], { changePct: -1 }) : null);
  const lead = (b: DailyBrief | null, writing: string | null = null, onIdea = vi.fn()) => (
    <Lead brief={b} date="Tuesday, December 22" now={now} names={names} get={both} writing={writing} onIdea={onIdea} onName={() => {}} />
  );

  it("leads with the day's read and what changed, never listing one name twice", () => {
    render(lead(brief()));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Shipping got tighter");
    expect(screen.getByText("Since yesterday’s brief")).toBeTruthy();
    expect(screen.getByText("1 new idea, 1 still standing. Dropped GE Vernova")).toBeTruthy();
    // CCJ is both the furthest-moved idea and the biggest mover on the list.
    expect(screen.getAllByText("CCJ")).toHaveLength(1);
    expect(screen.getByText("MSFT")).toBeTruthy();
  });

  it("puts a met kill condition first and opens that idea", () => {
    const onIdea = vi.fn();
    render(lead(brief({ changes: { since: "2026-12-21", newCount: 0, standingCount: 2, dropped: [], killed: [{ ticker: "CCJ", symbol: "CCJ", why: "w" }] } }), null, onIdea));
    const rows = screen.getAllByRole("listitem");
    expect(rows[0].textContent).toContain("CCJ hit its kill condition");
    fireEvent.click(within(rows[0]).getByRole("button"));
    expect(onIdea).toHaveBeenCalledWith(items[1]);
  });

  it("still has a heading while a brief is being written, and announces progress", () => {
    render(lead(null, "Reading the movers"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Writing today’s brief");
    expect(screen.getByRole("status").textContent).toContain("Reading the movers");
  });
});
