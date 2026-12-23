import { describe, it, expect } from "vitest";
import {
  cleanIntro, clip, isCutOff, isFiller, isNarration, isWhole, joinBrokenLines, joinIntro, oneLine, sentences, shortName, splitAction, splitChecks, splitIntro, splitSignals, stripNarration,
} from "./briefText";
import { resolveInstrument } from "./instruments";

// Stored in production, word for word up to the names in it.
const LEAKED = `Today's signals point to a commodity shock, a crowded AI complex, and insider buying in small banks as the headline movers.

I'll run a few targeted searches to verify the strongest convergences before committing calls.
===INTRO===
Today's signals point to a commodity shock, a crowded AI complex, and insider buying in small banks.`;

describe("joinBrokenLines", () => {
  it("rejoins a sentence that web-search citations broke apart", () => {
    expect(joinBrokenLines("Inventories fell\nfor a fourth week\n; Chile cut guidance\n(Reuters)\n.")).toBe("Inventories fell for a fourth week; Chile cut guidance (Reuters).");
  });
  it("keeps the breaks between list items and between finished sentences", () => {
    expect(joinBrokenLines("(1) First point.\n(2) Second\npoint.")).toBe("(1) First point.\n(2) Second point.");
    expect(joinBrokenLines("- one\n- two")).toBe("- one\n- two");
    expect(joinBrokenLines("Oil fell.\nGold rose.")).toBe("Oil fell.\nGold rose.");
  });
  it("puts single-line fields on one line and drops citation tags", () => {
    expect(oneLine("Backlog <cite index=\"1\">grew 12%</cite>\nin the\nthird quarter.")).toBe("Backlog grew 12% in the third quarter.");
  });
});

describe("sentences", () => {
  it("doesn't break on abbreviations or decimals", () => {
    expect(sentences("The U.S. dollar rose 0.4% vs. the yen. Gold fell 1.2%.")).toEqual(["The U.S. dollar rose 0.4% vs. the yen.", "Gold fell 1.2%."]);
  });
});

describe("narration", () => {
  it("recognises the desk talking about its own work", () => {
    for (const s of [
      "I'll run a few targeted searches to verify the strongest convergences before committing calls.",
      "I now have enough verified data to write the brief.",
      "Let me check the latest on tanker rates.",
      "Now I'll search for the copper headline.",
      "Based on my searches, the setup holds.",
      "Here is today's brief.",
    ]) expect(isNarration(s), s).toBe(true);
  });
  it("leaves a view about the market alone, first person or not", () => {
    for (const s of [
      "I'm leaning toward energy over technology this week.",
      "Rates and energy are pulling in opposite directions.",
      "Searching costs fell at Alphabet.",
      "Let's Encrypt is not a listed company.",
    ]) expect(isNarration(s), s).toBe(false);
  });
  it("recognises a report on the brief itself, and leaves the market's own words alone", () => {
    for (const s of [
      "Nothing new converged on construction.",
      "No signals converged on uranium today.",
      "There was no convergence in small banks.",
      "Standing copper and energy Watch calls lack confirmation, and gold miners remain the steadiest case.",
    ]) expect(isNarration(s), s).toBe(true);
    for (const s of [
      "Nothing moved copper more than the strike.",
      "No new tariffs were announced, and the dollar fell.",
      "Standing at $93.90, Brent is at its highest since June.",
      "US and German yields converged after the ECB meeting.",
      "Gold holds near $3,600 as yields stay high.",
    ]) expect(isNarration(s), s).toBe(false);
  });
  it("drops an exact repeat", () => {
    expect(stripNarration("Copper is short of supply again. Gold rose. Copper is short of supply again.")).toBe("Copper is short of supply again. Gold rose.");
  });
});

describe("cleanIntro and splitIntro", () => {
  it("keeps only what follows the last marker of a leaked draft", () => {
    expect(cleanIntro(LEAKED)).toBe("Today's signals point to a commodity shock, a crowded AI complex, and insider buying in small banks.");
  });
  it("falls back to the draft when nothing follows the marker", () => {
    expect(cleanIntro("Oil leads the day.\n===INTRO===\n")).toBe("Oil leads the day.");
  });
  it("uses a short first sentence as the headline", () => {
    expect(splitIntro("Freight is tight. Tanker rates rose for a third week.")).toEqual({ headline: "Freight is tight", read: "Tanker rates rose for a third week." });
  });
  it("cuts a long first sentence at a clause, and loses none of it", () => {
    expect(splitIntro("Rates and energy are pulling in opposite directions: long yields eased while crude slid for a second week, leaving refiners and bond proxies as the two places where signals agree."))
      .toEqual({ headline: "Rates and energy are pulling in opposite directions", read: "Long yields eased while crude slid for a second week, leaving refiners and bond proxies as the two places where signals agree." });
  });
  it("doesn't cut a list in half at its last comma", () => {
    const { headline } = splitIntro("Today's signals point to a commodity shock, a crowded AI complex, and insider buying in small banks: the clearest convergence is in copper-linked producers, where a drop has not yet reached estimates.");
    expect(headline).toBe("Today's signals point to a commodity shock, a crowded AI complex, and insider buying in small banks");
  });
  it("reads back exactly what the current format stores", () => {
    const h = "Freight and metals are tightening while the wider market waits", r = "Tanker rates rose. Copper stocks fell again.";
    expect(splitIntro(joinIntro(h, r))).toEqual({ headline: h, read: r });
    expect(splitIntro(joinIntro(null, r)).headline).toBe("Tanker rates rose");
    expect(joinIntro(null, null)).toBeNull();
  });
  it("has nothing to say about nothing", () => {
    expect(splitIntro("")).toEqual({ headline: null, read: null });
    expect(splitIntro(null)).toEqual({ headline: null, read: null });
  });
});

describe("splitAction", () => {
  it.each([
    ["Buy — capacity sold out into 2027", "Buy", "Capacity sold out into 2027"],
    ["BUY - the tape has not re-priced it", "Buy", "The tape has not re-priced it"],
    ["Watch: waits on the print", "Watch", "Waits on the print"],
    ["accumulate", "Accumulate", ""],
    ["Buy the dip while supply is short", "Buy", "The dip while supply is short"],
    ["", "", ""],
  ])("%s", (action, verb, hook) => { expect(splitAction(action)).toEqual({ verb, hook }); });
});

describe("splitChecks", () => {
  it("pulls the stored pair apart in either order, or one alone", () => {
    expect(splitChecks("Confirm: rates hold · Kill: rates fall")).toEqual({ confirm: "rates hold", kill: "rates fall" });
    expect(splitChecks("Kill: rates fall")).toEqual({ confirm: "", kill: "rates fall" });
    expect(splitChecks(null)).toEqual({ confirm: "", kill: "" });
  });
});

describe("splitSignals", () => {
  it.each([
    ["the current format", "Rates near $92,000 | Two directors bought | Stock up 4%", ["Rates near $92,000", "Two directors bought", "Stock up 4%"]],
    ["semicolons, but not inside brackets", "Peer up 12% (volume 3x; no news); supply headline via Reuters", ["Peer up 12% (volume 3x; no news)", "Supply headline via Reuters"]],
    ["a numbered list, broken mid-sentence", "(1) Peer signed a contract on\nDec 3 (Reuters).\n(2) Demand forecast raised.", ["Peer signed a contract on Dec 3 (Reuters)", "Demand forecast raised"]],
    ["a semicolon list that wrapped", "FRED USD/JPY 156.2; positioning at an extreme; \nPolymarket odds 41%", ["FRED USD/JPY 156.2", "Positioning at an extreme", "Polymarket odds 41%"]],
    ["one signal", "Two signals agreed.", ["Two signals agreed"]],
    ["nothing", "", []],
  ])("splits %s", (_n, text, want) => { expect(splitSignals(text)).toEqual(want); });
  it("caps the list and drops narration in it", () => {
    expect(splitSignals("a one | b two | c three | d four | e five")).toHaveLength(4);
    expect(splitSignals("Rates rose | I'll verify this with a search")).toEqual(["Rates rose"]);
  });
});

describe("shortName", () => {
  it.each([
    ["Copper producers (exposure to the 9.65% copper drop)", "FCX", "Copper producers"],
    ["Vistra Corp. (nuclear / data-centre power toll-taker)", "VST", "Vistra"],
    ["Bitcoin (BTC) / spot ETF flow reversal", "BTC", "Bitcoin"],
    ["USD/JPY", "USD/JPY", "Dollar/yen"],
    ["USD/JPY — yen carry unwind", "USD/JPY", "Dollar/yen"],
    ["Community banks with insider clusters", "—", "Community banks"],
    ["Lockheed Martin Corporation", "LMT", "Lockheed Martin"],
    ["House Co", "HSE", "House Co"],
    ["Tiffany & Co", "TIF", "Tiffany & Co"],
    ["", "HG=F", "Copper"],
  ])("%s", (raw, ticker, want) => { expect(shortName(raw, resolveInstrument(ticker))).toBe(want); });
  it("names a commodity for what it is, not for the companies that sell it", () => {
    const of = (name: string, ticker: string, cls: string) => shortName(name, resolveInstrument(ticker, name, cls));
    expect(of("Oil producers (WTI)", "CL=F", "Commodity")).toBe("WTI crude");
    expect(of("Copper miners", "HG=F", "Commodity")).toBe("Copper");
    expect(of("Natural gas suppliers", "NG", "Commodity")).toBe("Natural gas");
    // A fund or a share of those companies is what it says.
    expect(of("Gold miners (GDX)", "GDX", "ETF")).toBe("Gold miners");
    expect(of("Oil producers", "XLE", "ETF")).toBe("Oil producers");
    expect(of("Crude oil", "CL=F", "Commodity")).toBe("Crude oil");
  });
  it("never exceeds the limit or ends on a joining word", () => {
    const n = shortName("The International Association of Extremely Long Company Names");
    expect(n.length).toBeLessThanOrEqual(28);
    expect(n).not.toMatch(/ (of|and|the)$/);
  });
});

describe("whether an item is worth showing", () => {
  const whole = { name: "Frontline", thesis: "t", action: "Buy — x", confirm: "", kill: "Rates fall." };
  it("needs a name, a reason, a call and one way to be wrong or right", () => {
    expect(isWhole(whole)).toBe(true);
    expect(isWhole({ ...whole, action: "" })).toBe(false);
    expect(isWhole({ ...whole, kill: "" })).toBe(false);
  });
  it("spots an item the output ran out in", () => {
    expect(isCutOff(whole)).toBe(false);
    expect(isCutOff({ ...whole, kill: "Rates fall below $55" })).toBe(true);
    expect(isCutOff({ ...whole, confirm: "x", kill: "" })).toBe(true);
  });
  it("spots a slot-filler", () => {
    expect(isFiller({ name: "Negative control: Exxon", action: "Watch — no signal here", thesis: "" })).toBe(true);
    expect(isFiller({ name: "Exxon", action: "Watch — waits on OPEC", thesis: "Refining margins are rising." })).toBe(false);
  });
  it("clips at a word", () => {
    expect(clip("one two three four", 12)).toBe("one two…");
  });
});
