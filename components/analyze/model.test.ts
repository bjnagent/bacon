import { describe, it, expect } from "vitest";
import {
  TOOLS, chatNotes, clockOf, countStances, listPoints, liveText, parseEstimates, progressOf, splitLead, stancesSoFar,
  tickerIn, trimPartial, undash, verdictParts, verdictSentence,
} from "./model";
import { parseBriefing } from "@/lib/parsers";
import { ROUTE_GATES } from "@/lib/plans";
import type { PriceSeries } from "@/lib/marketTypes";

const series = (last = 100): PriceSeries => ({
  symbol: "ABC", priced: "ABC", label: "ABC", kind: "equity", unit: "$", decimals: 2,
  points: [{ d: "2026-12-17", c: 90 }, { d: "2026-12-18", c: 95 }, { d: "2026-12-21", c: last }],
  last, change: 5, changePct: 5, asOf: "2026-12-21", live: false, source: "test", usual: null,
} as unknown as PriceSeries);

describe("verdictParts", () => {
  it("splits the call, conviction and labelled lines", () => {
    const v = verdictParts("**Buy** · conviction 4/5\n12-mo estimates: bear est. -10%, base est. +8%\nEntry thinking: wait for a pullback\nWrong if: guidance is cut\nA stray note.");
    expect(v.call).toBe("Buy");
    expect(v.conviction).toBe(4);
    expect(v.details.map((d) => d.label)).toEqual(["12-mo estimates", "Entry thinking", "Wrong if"]);
    expect(v.notes).toEqual(["A stray note."]);
    expect(verdictSentence(v)).toBe("Buy, with high conviction");
  });

  it("keeps a non-standard headline and ignores impossible convictions", () => {
    const v = verdictParts("Accumulate slowly · conviction 9/5");
    expect(v.call).toBeNull();
    expect(v.conviction).toBeNull();
    expect(verdictSentence(v)).toBe("Accumulate slowly · conviction 9/5");
    expect(verdictParts(undefined)).toMatchObject({ call: null, headline: "", details: [] });
  });
});

describe("parseEstimates", () => {
  it("reads price levels, and why", () => {
    const e = parseEstimates("bear $80, base $120, bull $150 — orders pause, hold or double (est.)", series(), "2026-12-21T10:00:00Z");
    expect(e?.points.map((p) => p.level)).toEqual([80, 120, 150]);
    expect(e?.why).toBe("orders pause, hold or double (est.)");
  });

  it("measures percentages from the close on the day they were written, not from now", () => {
    const e = parseEstimates("bear est. -10%, base est. +8%, bull est. +20%", series(200), "2026-12-18T21:00:00Z");
    expect(e?.points.map((p) => Math.round(p.level * 100) / 100)).toEqual([85.5, 102.6, 114]);
  });

  it("draws nothing it can't read in full", () => {
    const s = series();
    expect(parseEstimates("bear $80, base $120", s, null)).toBeNull();
    expect(parseEstimates("bear $80, base $70, bull $150", s, null)).toBeNull();
    expect(parseEstimates("bear about 8x earnings, base $120, bull $150", s, null)).toBeNull();
    expect(parseEstimates("bear $8,000, base $12,000, bull $15,000", s, null)).toBeNull();
    expect(parseEstimates("bear $80, base $120, bull $150", null, null)).toBeNull();
  });
});

describe("a run in progress", () => {
  it("names what is happening from what has arrived, and nothing else", () => {
    expect(progressOf("", false, true)).toMatchObject({ now: null, done: 0 });
    expect(progressOf("===SUMMARY===\nS.\n===FUNDAMENTAL===\n[Mixed] A.\n===VALUATION===\n[Mi", true, true)).toMatchObject({
      now: "VALUATION", done: 1, state: { FUNDAMENTAL: "done", VALUATION: "writing", RISK: "waiting" }, stage: "Writing: the price tag",
    });
  });

  it("never shows half-arrived markers, tags or labels", () => {
    expect(trimPartial("Rates are falling.\n===MACR")).toBe("Rates are falling.\n");
    expect(trimPartial("Rates are falling.\n===MACRO===")).toBe("Rates are falling.\n===MACRO===");
    expect(liveText("[Caut")).toBe("");
    expect(liveText("Two directors bought.\nVeri")).toBe("Two directors bought.");
  });

  it("counts only the reads that landed until it is done", () => {
    const b = parseBriefing("===RISK===\n[Cautious] x");
    expect(Object.keys(stancesSoFar(b, false))).toEqual(["RISK"]);
    expect(stancesSoFar(b, true).MACRO).toBe("limited-data");
    expect(countStances(stancesSoFar(b, false))).toBe("1 cautious");
  });

  it("writes elapsed time the way people do", () => {
    expect([clockOf(900), clockOf(41_000), clockOf(65_400)]).toEqual(["0s", "41s", "1:05"]);
  });
});

describe("lists and prose", () => {
  it("strips list markers and splits a leading name", () => {
    expect(listPoints("1. First\n2) Second\n- Third")).toEqual(["First", "Second", "Third"]);
    expect(splitLead("**Acme (ACME)** — 2nd degree — supplies the chokepoint")).toEqual({ lead: "Acme (ACME)", rest: "2nd degree — supplies the chokepoint" });
    expect(splitLead("No dash here")).toEqual({ lead: "", rest: "No dash here" });
  });

  it("only treats a ticker in brackets as a ticker", () => {
    expect(tickerIn("Acme (ACME)")).toBe("ACME");
    expect(tickerIn("Acme (NYSE: BRK.B)")).toBe("BRK.B");
    expect(tickerIn("OPEC members")).toBeNull();
  });

  it("shows spaced dashes as commas", () => expect(undash("Cheap — for now")).toBe("Cheap, for now"));
});

describe("chat + tools", () => {
  it("hands chat the reads on screen", () => {
    const notes = chatNotes(parseBriefing("===SUMMARY===\nSynth.\n===MACRO===\n[Cautious] Rates.\n===VERDICT===\nHold · conviction 3/5\nWrong if: x"));
    expect(notes).toContain("Summary: Synth.");
    expect(notes).toContain("Macro / Reg: cautious");
    expect(notes).toContain("Verdict: Hold · conviction 3/5");
    expect(chatNotes(null)).toBeUndefined();
  });

  it("gates every tool on its plan feature", () => {
    for (const t of TOOLS) expect(ROUTE_GATES[t.key]?.feature).toBe(t.feature);
  });
});
