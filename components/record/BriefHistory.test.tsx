// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { BriefHistory, BriefSheet, KillAlerts, briefsLine } from "./BriefHistory";
import { CallList } from "./CallList";
import { CallSheet } from "./CallSheet";
import { activeKills, seedRoi, type BriefRow } from "./briefModel";
import { AppCtx, type AppApi } from "@/components/app/AppContext";
import type { BriefHistoryApi } from "./useBriefHistory";
import { recordView, type RecordCall } from "./recordModel";

vi.mock("@/lib/native", () => ({ haptic: () => {} }));
vi.mock("@/lib/client/market", () => ({ useSeries: () => ({ get: () => null, loading: false }) }));

afterEach(cleanup);

const brief = (p: Partial<BriefRow>): BriefRow => ({
  id: "b1", brief_date: "2026-10-09", intro: "The desk's read.", caveat: null, reviewed_at: null,
  items: [
    { name: "Taiwan Semiconductor", ticker: "TSM", cls: "Equity / Stock", horizon: "3–6 months", thesis: "Capacity sold out.", signals: "", checks: "Kill: guide-down", action: "Accumulate", target: "est. +14%" },
    { name: "Copper", ticker: "HG", cls: "Commodity", horizon: "3–6 months", thesis: "Inventories drawing.", signals: "", checks: "" },
  ],
  ...p,
});

const api = (over: Partial<BriefHistoryApi> = {}): BriefHistoryApi => ({
  roiFor: () => undefined, priceError: {}, pricing: null, reviewing: null, openId: "b1",
  open: vi.fn(), close: vi.fn(), price: vi.fn(), review: vi.fn(),
  score: { pricedDays: 0, invested: 0, value: 0, roiPct: 0, spyValue: null, alphaPct: null, wins: 0, losses: 0, graded: 0, hitRatePct: null },
  ...over,
});

const sheet = (b: BriefRow, a = api(), left: number | null = 9) => (
  <AppCtx.Provider value={{ remaining: () => left } as unknown as AppApi}><BriefSheet briefs={[b]} api={a} /></AppCtx.Provider>
);

describe("kill alerts", () => {
  const killed = brief({ kill_alert: { at: "2026-10-10T06:00:00Z", items: [{ ticker: "TSM", name: "Taiwan Semiconductor", why: "Guided advanced-node utilisation down" }] } });

  it("surfaces each tripped kill condition with its reason and a way into the brief", () => {
    const onOpen = vi.fn();
    render(<KillAlerts briefs={[killed, brief({ id: "b2" })]} onOpen={onOpen} />);
    expect(screen.getByText("TSM looks wrong now")).toBeTruthy();
    expect(screen.getByText(/Guided advanced-node utilisation down/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open the brief" }));
    expect(onOpen).toHaveBeenCalledWith("b1");
  });

  it("names a commodity rather than printing its data code", () => {
    render(<KillAlerts briefs={[brief({ kill_alert: { items: [{ ticker: "HG=F", name: "Copper miners", why: "Stocks rebuilt" }] } })]} onOpen={() => {}} />);
    expect(screen.getByText("Copper looks wrong now")).toBeTruthy();
  });

  it("keeps old alerts out of the banner (they stay on their brief)", () => {
    const { container } = render(<KillAlerts briefs={[killed]} onOpen={() => {}} since="2026-10-20" />);
    expect(container.textContent).toBe("");
  });

  it("renders nothing when no kill condition has tripped", () => {
    const { container } = render(<KillAlerts briefs={[brief({})]} onOpen={() => {}} />);
    expect(container.textContent).toBe("");
    expect(activeKills([brief({})])).toEqual([]);
  });
});

describe("brief sheet", () => {
  it("shows each idea's $10K result where priced, and why not where it couldn't be", () => {
    const roi = {
      results: [
        { name: "Taiwan Semiconductor", ticker: "TSM", entryDate: "2026-10-09", entryClose: 100, asOfDate: "2026-10-10", asOfClose: 108.5, invested: 10_000, value: 10_850, roiPct: 8.5 },
        { name: "Copper", ticker: "HG", skipped: "no price history" },
      ],
      totals: { count: 1, invested: 10_000, value: 10_850, roiPct: 8.5, asOf: "2026-10-10", spyPct: 1.5, alphaPct: 7 },
    };
    render(sheet(brief({}), api({ roiFor: () => roi })));
    expect(screen.getByText(/\$10,000 is now \$10,850\. \$100\.00 on Oct 9, \$108\.50 on Oct 10/)).toBeTruthy();
    expect(screen.getByText("Not priced: no price history.")).toBeTruthy();
    expect(screen.getByText(/The S&P 500 moved/).textContent).toMatch(/\$10,850\.00.*\+8\.5% as of Oct 10.*moved \+1\.5% over the same days/);
    expect(screen.getByRole("button", { name: "Check how it aged" })).toBeTruthy();
  });

  it("states a checked idea's result as a word, never as a coloured pill", () => {
    const checked = brief({ reviewed_at: "2026-11-10", items: [{ ...brief({}).items[0], verdict: "invalidated", outcome: "Utilisation was guided down." }] });
    const { baseElement } = render(sheet(checked));
    expect(screen.getByText("Proved wrong.")).toBeTruthy();
    expect(baseElement.querySelector(".ui-badge")).toBeNull();
    expect(screen.getByRole("button", { name: "Check again how it aged" })).toBeTruthy();
  });

  it("says what a check costs before it is tapped", () => {
    render(sheet(brief({})));
    expect(screen.getByText("Checking how it aged uses 1 refresh. 9 left this month.")).toBeTruthy();
    cleanup();
    render(sheet(brief({}), api(), 0));
    expect(screen.getByText("No refreshes left this month.")).toBeTruthy();
  });

  it("seeds stored snapshots so opening a priced day doesn't re-price it", () => {
    const seeded = seedRoi([brief({ roi: { invested: 20_000, value: 21_000, roiPct: 5, count: 2, asOf: "2026-10-10" } }), brief({ id: "b2" })]);
    expect(Object.keys(seeded)).toEqual(["b1"]);
    expect(seeded.b1.totals).toMatchObject({ count: 2, invested: 20_000, value: 21_000 });
  });
});

describe("call list", () => {
  const c = (p: Partial<RecordCall>): RecordCall => ({
    id: Math.random().toString(36).slice(2), instrument: "X", action: "buy", source: "brief", conviction: 3, targetText: null,
    calledAt: "2026-08-01", horizonDate: "2026-11-01", actualPct: null, benchPct: null, hit: null, settled: false,
    crowded: null, targetErrPct: null, ...p,
  });
  const calls: RecordCall[] = [
    c({ instrument: "NVDA", actualPct: 21, benchPct: 6, hit: true, settled: true }),
    c({ instrument: "XOM", actualPct: -3, benchPct: 2, hit: false, settled: true }),
    c({ instrument: "TSM", calledAt: "2026-10-06" }),
  ];

  it("filters for reading, and hands over the call that was opened", () => {
    const onOpen = vi.fn();
    render(<CallList calls={recordView(calls).all} today="2026-10-11" onOpen={onOpen} />);
    expect(screen.getAllByRole("rowheader")).toHaveLength(3);
    fireEvent.click(screen.getByRole("tab", { name: "Wrong 1" }));
    expect(screen.getAllByRole("rowheader")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "XOM" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Open 1" }));
    fireEvent.click(screen.getByRole("button", { name: "TSM" }));
    expect(onOpen).toHaveBeenCalledWith(calls[2].id);
  });

  it("lists ten at a time", () => {
    const many = Array.from({ length: 60 }, (_, i) => c({ instrument: `N${i}` }));
    render(<CallList calls={recordView(many).all} today="2026-10-11" onOpen={() => {}} />);
    expect(screen.getAllByRole("rowheader")).toHaveLength(10);
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole("button", { name: /^Show \d+ more$/ }));
    expect(screen.getAllByRole("rowheader")).toHaveLength(60);
    expect(screen.queryByRole("button", { name: /more$/ })).toBeNull();
  });

  it("explains an open call, and leads to the name rather than spending an analysis", () => {
    const onOpenName = vi.fn(), onClose = vi.fn();
    render(<CallSheet scored={recordView(calls).all[2]} today="2026-10-11" onClose={onClose} onOpenName={onOpenName} />);
    expect(screen.getByRole("dialog", { name: "TSM" })).toBeTruthy();
    expect(screen.getByText(/First priced Nov 5, 2026, 30 days after the call/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open TSM" }));
    expect(onOpenName).toHaveBeenCalledWith("TSM", "Equity / Stock");
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps to the present tense while a call can still turn round", () => {
    const show = (settled: boolean, horizonDate: string) => render(<CallSheet scored={recordView([{ ...calls[0], actualPct: 5, benchPct: 2, hit: true, settled, horizonDate }]).all[0]} today="2026-10-11" onClose={() => {}} />);
    show(false, "2027-01-01");
    expect(screen.getByRole("dialog").textContent).toMatch(/It has moved \+5\.0% so far\..*so it is 3\.0 points ahead/);
    cleanup();
    show(true, "2026-10-01");
    expect(screen.getByRole("dialog").textContent).toMatch(/It moved \+5\.0% by Oct 1\..*so it finished 3\.0 points ahead/);
  });

  it("says why a listed call wasn't counted, and doesn't offer to open something with no price", () => {
    const scored = recordView([{ ...calls[0], instrument: "Copper producers", gradedSymbol: "void" }]).all[0];
    render(<CallSheet scored={scored} today="2026-10-11" onClose={() => {}} onOpenName={() => {}} />);
    expect(screen.getByText("Not graded")).toBeTruthy();
    expect(screen.getByText(/names no single thing with a price/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Open/ })).toBeNull();
  });
});

describe("past briefs", () => {
  it("lists each brief by its headline, its ideas and how they did", () => {
    const a = api({ openId: null });
    render(<BriefHistory briefs={[brief({ intro: "Tankers got tighter. Chips slipped.", roi: { invested: 20_000, value: 21_000, roiPct: 5, count: 2 } })]} api={a} />);
    const row = screen.getByRole("button", { name: /Tankers got tighter/ });
    expect(row.textContent).toMatch(/Oct 9.*2 ideas.*\+5\.0%/);
    fireEvent.click(row);
    expect(a.open).toHaveBeenCalledWith("b1");
  });

  it("says how each day's settled calls did", () => {
    const b = brief({ brief_date: "2026-09-01" });
    render(<BriefHistory briefs={[b]} api={api()} results={new Map([["2026-09-01", { right: 1, settled: 4 }]])} />);
    expect(screen.getByText(/1 of 4 settled calls right/)).toBeTruthy();
    cleanup();
    render(<BriefHistory briefs={[b]} api={api()} results={new Map([["2026-09-01", { right: 0, settled: 1 }]])} />);
    expect(screen.getByText(/Its one settled call was wrong/)).toBeTruthy();
  });

  it("adds the shelf up in one line", () => {
    const score = { ...api().score, pricedDays: 2, invested: 30_000, value: 31_500, alphaPct: -1.25, wins: 3, graded: 7 };
    expect(briefsLine(score)).toBe("$30,000 across the 2 briefs priced so far would be worth $31,500, 1.3 points behind the S&P\u00a0500. 3 of 7 checked ideas played out.");
    expect(briefsLine(api().score)).toBe("Open one to see what its ideas did next.");
  });
});
