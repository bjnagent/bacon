// Stored rows and typed tickers can hold any text at all, and the nightly jobs
// read everyone's on one thread. How long that takes must not depend on what one
// row contains.
import { describe, it, expect } from "vitest";
import { cleanIntro, oneLine, stripMarkers } from "./briefText";
import { toDailyBrief, type BriefRow } from "./briefView";
import { resolveInstrument } from "./instruments";
import { standingFrom } from "./standing";

const timed = (f: () => unknown): number => { const t = performance.now(); f(); return performance.now() - t; };
const LONG = 40_000;
const spaces = `a${" ".repeat(LONG)}b`;
/** Text built to be slow for one rule or another, each far longer than any real field. */
const awkward: Record<string, string> = {
  spaces,
  "blank lines": `a${" \n".repeat(LONG / 2)}b`,
  "an open marker": `===A${" ".repeat(LONG)}b`,
  "open tags": "<cite".repeat(LONG / 5),
  "legal tails": `a${" inc".repeat(LONG / 4)}`,
  brackets: "(".repeat(LONG),
  equals: "=".repeat(LONG),
};

describe("text of any length", () => {
  it.each(Object.entries(awkward))("strips markers from %s quickly", (_, text) => {
    expect(timed(() => { stripMarkers(text); oneLine(text); cleanIntro(text); })).toBeLessThan(400);
  });

  it.each(Object.entries(awkward))("reads a stored brief full of %s quickly", (_, text) => {
    const item = { name: text, ticker: text, cls: text, horizon: text, thesis: text, signals: text, checks: `Kill: ${text}`, action: `Buy — ${text}`, target: text };
    const row = (day: number): BriefRow => ({ id: `r${day}`, brief_date: `2026-12-${day}`, intro: text, caveat: text, items: Array.from({ length: 5 }, () => item) });
    const rows = [row(20), row(21), row(22)];
    expect(timed(() => toDailyBrief(rows[2], rows))).toBeLessThan(1500);
    expect(timed(() => standingFrom(rows, "2026-12-23", () => null))).toBeLessThan(1500);
  });

  it.each(Object.entries(awkward))("looks up a ticker made of %s quickly", (_, text) => {
    expect(timed(() => resolveInstrument(text, text, text))).toBeLessThan(200);
    expect(timed(() => resolveInstrument(null, text))).toBeLessThan(200);
  });

  it("doesn't read a ticker out of the start of a very long text", () => {
    expect(resolveInstrument(`FRO ${"and more ".repeat(60)}`)).toBeNull();
  });

  it("ignores stored fields that aren't text instead of failing on them", () => {
    const row = { id: "r", brief_date: "2026-12-22", intro: 7, caveat: null, items: [null, "x", { name: ["a"], ticker: 1, thesis: "T", action: "Buy", checks: "Kill: k." }, { name: "Frontline", ticker: "FRO", cls: "Equity", thesis: "Rates rose.", action: "Buy — rates", checks: "Confirm: a. · Kill: b." }] } as unknown as BriefRow;
    expect(toDailyBrief(row).items.map((i) => i.ticker)).toEqual(["FRO"]);
  });

  it("still strips a marker left at the end", () => {
    expect(stripMarkers("Freight is tight. === ")).toBe("Freight is tight.");
    expect(stripMarkers("A <cite index=\"1\">b</cite> ===READ=== c")).toBe("A b \n c");
  });
});
