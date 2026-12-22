// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { parseBriefing } from "@/lib/parsers";
import { ApiError } from "@/lib/client/api";
import type { AnalysisMeta } from "@/lib/analysisStore";
import type { PriceSeries } from "@/lib/marketTypes";
import { FigureCheck, Gaps, Verdict } from "./Verdict";
import Reads from "./Reads";
import { ToolRow, type ToolRowProps } from "./DeepTools";
import { READ, TOOL_BY_KEY, progressOf } from "./model";
import { SPLIT } from "./Reads";

const paywall = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client/paywall", () => ({ openPaywall: paywall }));

/** Wide: the reads sit beside a reading pane. Otherwise they open in place. */
const wide = (on: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: on && q === SPLIT, addEventListener: () => {}, removeEventListener: () => {} }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); paywall.mockReset(); });

// Illustrative fixture in the model's delimited format, not market data.
const read = (k: string, stance: string, body: string) => `===${k}===\n[${stance}] ${body}\nVerify: the latest filing`;
const FULL = [
  "===SUMMARY===\nDemand is running ahead of supply; the debate is how long that lasts.",
  read("FUNDAMENTAL", "Constructive", "Cash generation is strong relative to the multiple."),
  read("VALUATION", "Mixed", "Growth runway is priced generously."),
  read("TECHNICAL", "Constructive", "Trend intact above rising averages."),
  read("HEALTH", "Constructive", "Orderly stack; not over-extended."),
  read("FACTOR", "Mixed", "Momentum strong, value weak."),
  read("MACRO", "Cautious", "Export rules are a live risk."),
  read("SIGNALS", "Mixed", "Insider selling under plans; institutions adding."),
  read("RISK", "Cautious", "Customer concentration; size modestly."),
  "===VERDICT===\nBuy · conviction 4/5\n12-mo estimates: bear $80, base $120, bull $150 — orders pause, hold or double\nWrong if: a guide-down on the next print",
  "===BOTTOMLINE===\nOwn it, with a short leash.",
].join("\n");
const PARTIAL = `${FULL.split("===FACTOR===")[0]}===FACTOR===\n[Mixed] Momentum strong, val`;

const meta = (gaps: AnalysisMeta["gaps"] = []): AnalysisMeta => ({
  id: "11111111-1111-4111-8111-111111111111", symbol: "NKE", query: "Nike", assetClass: "Equity / Stock",
  generatedAt: "2026-12-21T15:00:00Z", cache: "miss", shared: false, verified: false, resolved: null, gaps,
});
const series = {
  symbol: "NKE", priced: "NKE", label: "NKE", kind: "equity", unit: "$", decimals: 2, points: [{ d: "2026-12-18", c: 99 }, { d: "2026-12-21", c: 100 }],
  last: 100, change: 1, changePct: 1, asOf: "2026-12-21", live: false, source: "test", usual: null,
} as unknown as PriceSeries;

const verdict = (body: string, streaming: boolean) => (
  <Verdict briefing={parseBriefing(body)} meta={meta()} series={series} progress={progressOf(body, true, streaming)} streaming={streaming} epoch={1} />
);

describe("Verdict", () => {
  it("leads with the call as a sentence, then why, the estimates and what would prove it wrong", () => {
    render(verdict(FULL, false));
    expect(screen.getByRole("heading", { name: "Buy, with high conviction" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Conviction 4 of 5" })).toBeTruthy();
    expect(screen.getByText("The eight reads: 3 positive, 3 mixed, 2 cautious")).toBeTruthy();
    expect(screen.getByText("If it goes badly").nextSibling?.textContent).toBe("$80.00");
    expect(screen.getByText(/The dot is the price now, \$100\.00/)).toBeTruthy();
    expect(screen.getByText("A guide-down on the next print")).toBeTruthy();
  });

  it("says what is really happening while it runs, and never a call before there is one", () => {
    render(verdict(PARTIAL, true));
    expect(screen.getByRole("heading", { name: "Writing: style" })).toBeTruthy();
    expect(screen.getByText(/4 of 8 reads in/)).toBeTruthy();
    expect(screen.getByRole("timer").textContent).toBe("0s");
    expect(screen.queryByRole("img", { name: /Conviction/ })).toBeNull();
  });

  it("shows estimates it can't read as written, not as invented prices", () => {
    render(verdict(FULL.replace("bear $80, base $120, bull $150", "bear 8x earnings, base 12x, bull 15x"), false));
    expect(screen.getByText("In 12 months").nextSibling?.textContent).toContain("8x earnings");
    expect(screen.queryByText("If it goes badly")).toBeNull();
  });
});

describe("Reads", () => {
  it("lists all eight from the first second, in plain words, and marks where it has got to", () => {
    wide(false);
    const { container } = render(<Reads briefing={parseBriefing(PARTIAL)} progress={progressOf(PARTIAL, true, true)} streaming />);
    expect(container.querySelectorAll("[data-read]")).toHaveLength(8);
    for (const r of Object.values(READ)) expect(screen.getByText(r.name)).toBeTruthy();
    expect(screen.getAllByText("Waiting")).toHaveLength(3);
    expect(screen.getByText("Writing")).toBeTruthy();
    // Nothing to open yet, so it isn't a button.
    expect(screen.queryByRole("button", { name: /The economy/ })).toBeNull();
    expect(container.textContent).not.toMatch(/\[Mixed\]|===/);
  });

  it("opens in place on a phone, with what to check", () => {
    wide(false);
    render(<Reads briefing={parseBriefing(FULL)} progress={progressOf(FULL, true, false)} streaming={false} />);
    const row = screen.getByRole("button", { name: /The economy/ });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(within(row).getByText("Cautious")).toBeTruthy();
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Check it yourself:")).toBeTruthy();
  });

  it("keeps one open beside the list on a wide screen", () => {
    wide(true);
    render(<Reads briefing={parseBriefing(FULL)} progress={progressOf(FULL, true, false)} streaming={false} />);
    expect(screen.getByRole("article", { name: "The business" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /What could go wrong/ }));
    expect(within(screen.getByRole("article", { name: "What could go wrong" })).getByText(/Customer concentration/)).toBeTruthy();
  });

  it("follows the one being written until the reader picks another", () => {
    wide(true);
    const at = (body: string, streaming = true) => <Reads briefing={parseBriefing(body)} progress={progressOf(body, true, streaming)} streaming={streaming} />;
    const { rerender } = render(at(PARTIAL));
    expect(screen.getByRole("article", { name: "Style" })).toBeTruthy();
    const next = `${FULL.split("===MACRO===")[0]}===MACRO===\n[Cautious] Export`;
    rerender(at(next));
    expect(screen.getByRole("article", { name: "The economy" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /The business/ }));
    rerender(at(FULL, false));
    expect(screen.getByRole("article", { name: "The business" })).toBeTruthy();
  });
});

describe("honesty notes", () => {
  it("states missing data in plain words", () => {
    render(<Gaps meta={meta(["unmatched", "no_price"])} name="Nike" />);
    const note = screen.getByRole("note").textContent;
    expect(note).toContain("Some data was missing from this run.");
    expect(note).toContain("“Nike” didn’t match a listed symbol");
    expect(note).toContain("couldn’t get a current price");
    cleanup();
    expect(render(<Gaps meta={meta()} name="Nike" />).container.textContent).toBe("");
  });

  const withFigure = FULL.replace("Cash generation is strong relative to the multiple.", "Revenue grew 94% last year.");
  it("flags figures with no source, and only once the text is complete", () => {
    render(<FigureCheck briefing={parseBriefing(withFigure)} done />);
    expect(screen.getByText(/1 of 1 figure in this text has no source beside it/)).toBeTruthy();
    expect(screen.getByText("94%")).toBeTruthy();
    cleanup();
    expect(render(<FigureCheck briefing={parseBriefing(withFigure)} done={false} />).container.textContent).toBe("");
  });

  it("says so when every figure names a source or is an estimate, and nothing when there are none", () => {
    const sourced = withFigure.replace("94% last year.", "94% per the latest 10-K.").replace("Growth runway is priced generously.", "Our base case target implies 25x forward earnings.");
    render(<FigureCheck briefing={parseBriefing(sourced)} done />);
    expect(screen.getByText(/All 2 figures in this text name a source or are marked as estimates/)).toBeTruthy();
    cleanup();
    expect(render(<FigureCheck briefing={parseBriefing(FULL)} done />).container.textContent).toBe("");
  });
});

describe("Push on it", () => {
  const row = (over: Partial<ToolRowProps> = {}) => {
    const p: ToolRowProps = { tool: TOOL_BY_KEY.chain, open: true, allowed: true, ready: true, status: { loading: false, error: null }, onToggle: vi.fn(), onRun: vi.fn(), onName: vi.fn(), ...over };
    render(<ToolRow {...p} />);
    return p;
  };

  it("names the plan a locked question comes with, and never runs it", () => {
    const p = row({ allowed: false, planName: "Pro" });
    expect(screen.getByText("On Desk")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See Desk" }));
    expect(paywall).toHaveBeenCalledWith({ reason: "feature", feature: "chain", suggested: "desk" });
    expect(p.onRun).not.toHaveBeenCalled();
  });

  it("opens a saved answer even when the plan no longer includes the question", () => {
    row({ allowed: false, result: { MAP: "Four buyers, one foundry." } });
    expect(screen.getByText("Four buyers, one foundry.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /See/ })).toBeNull();
  });

  it("links the names in an answer to their pages", () => {
    const p = row({ result: { WINNERS: "- Micron (MU) — 2nd degree — memory is sold out\n- Older makers — lose share" } });
    fireEvent.click(screen.getByRole("button", { name: "Micron (MU)" }));
    expect(p.onName).toHaveBeenCalledWith("MU");
    expect(screen.queryByRole("button", { name: "Older makers" })).toBeNull();
  });

  it("waits for the reads, and offers a retry after an error", () => {
    row({ ready: false });
    expect(screen.getByText("After the reads")).toBeTruthy();
    cleanup();
    const p = row({ status: { loading: false, error: new ApiError(502, { error: "That came back empty. Please try again." }) } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(p.onRun).toHaveBeenCalledTimes(1);
  });
});
