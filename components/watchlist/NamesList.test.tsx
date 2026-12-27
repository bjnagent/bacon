// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import type { MarketClock, PriceSeries } from "@/lib/marketTypes";
import { NamesList } from "./NamesList";
import type { NameRow } from "./logic";

afterEach(cleanup);

const clock: MarketClock = { today: "2026-12-22", lastSession: "2026-12-21", isOpen: false, closeLabel: "Yesterday’s close" };
const series = (over: Partial<PriceSeries> = {}): PriceSeries => ({
  symbol: "NVDA", priced: "NVDA", label: "NVDA", kind: "equity", unit: "$", decimals: 2, points: [{ d: "2026-12-18", c: 180 }, { d: "2026-12-21", c: 183.7 }],
  last: 183.7, change: 3.1, changePct: 1.7, asOf: "2026-12-21", live: false, source: "daily close", usual: null, ...over,
});
const rows: NameRow[] = [
  { id: "a", symbol: "NVDA", asset_class: "Equity / Stock", lean: "constructive", update_text: "Spending plans held.", last_scan_at: null, status: "ok" },
  { id: "b", symbol: "HG=F", asset_class: "Commodity", lean: null, update_text: null, last_scan_at: null, status: "pending" },
];
const run = vi.fn();

function mount(over: Partial<Parameters<typeof NamesList>[0]> = {}) {
  const onOpen = vi.fn();
  render(
    <NamesList
      rows={rows} get={(r) => (r.symbol === "NVDA" ? series() : null)} loading={false} clock={clock} checking={{}} inBrief={(r) => r.id === "b"} tonight
      menu={(r) => [{ id: "one", label: `First for ${r.id}`, icon: null, run }, { id: "two", label: "Second", icon: null, run }]} onOpen={onOpen} {...over}
    />,
  );
  return { onOpen, row: (name: string) => screen.getByRole("button", { name: `Open ${name}` }).closest<HTMLElement>("[role=row]")! };
}

describe("NamesList", () => {
  it("shows the price, the move and Bacon's read, and says so when there is no price", () => {
    const { row } = mount();
    expect(row("NVDA").textContent).toContain("$183.70");
    expect(row("NVDA").textContent).toContain("+1.7%");
    expect(row("NVDA").textContent).toContain("Positive");
    expect(row("Copper").textContent).toContain("No price");
    expect(row("Copper").textContent).not.toMatch(/\d/);
  });

  it("calls a provider code by its name, and marks what is in the latest brief", () => {
    const { row } = mount();
    expect(screen.queryByText("HG=F")).toBeNull();
    expect(within(row("Copper")).getByText("In the latest brief")).toBeTruthy();
    expect(within(row("NVDA")).queryByText("In the latest brief")).toBeNull();
  });

  it("dates a price only when it isn't from the last session", () => {
    const { row } = mount({ get: (r) => series(r.symbol === "NVDA" ? {} : { asOf: "2026-12-11", unit: "$", last: 5.31 }) });
    expect(row("NVDA").textContent).not.toMatch(/close/);
    expect(row("Copper").textContent).toContain("Dec 11 close");
  });

  it("doesn't say No price while prices are on their way", () => {
    mount({ loading: true, get: () => null });
    expect(screen.queryByText("No price")).toBeNull();
  });

  it("never guesses a stance before the first read, or promises a check that won't run", () => {
    const unread = (n: number) => Array.from({ length: n }, (_, i): NameRow => ({ ...rows[1], id: `u${i}`, symbol: `N${i}`, asset_class: "Equity / Stock" }));
    mount({ rows: unread(3) });
    expect(screen.getAllByText("Bacon will check the news on new names within a day.")).toHaveLength(1); // not under each of them
    cleanup();
    mount({ rows: unread(7) }); // more than one night covers
    expect(screen.getByText(/6 names a day, so new ones can take a few days/)).toBeTruthy();
    cleanup();
    mount({ rows: unread(3), tonight: false });
    expect(screen.getByText("Bacon hasn’t checked the news on these yet.")).toBeTruthy();
    cleanup();
    mount({ rows: [rows[0]] });
    expect(screen.queryByText(/^Bacon (checks|will|hasn’t)/)).toBeNull();
  });

  it("opens the row, and shows a check in progress", () => {
    const { onOpen } = mount({ checking: { a: true } });
    expect(screen.getByRole("status").textContent).toBe("Checking the news");
    fireEvent.click(screen.getByRole("button", { name: "Open NVDA" }));
    expect(onOpen).toHaveBeenCalledWith(rows[0]);
  });

  it("keeps the rest behind a menu that works from the keyboard", () => {
    const { onOpen } = mount();
    const more = screen.getByRole("button", { name: "More for NVDA" });
    fireEvent.click(more);
    const [first, second] = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowDown" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("menuitem", { name: "Second" }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });
});
