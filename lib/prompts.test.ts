import { describe, it, expect } from "vitest";
import { MAX_NAME } from "./briefText";
import { parseOpportunities } from "./parsers";
import { moversScoutPrompt, opportunityBriefPrompt } from "./prompts";

const research = opportunityBriefPrompt(false), advice = opportunityBriefPrompt(true);

describe("opportunityBriefPrompt", () => {
  it("asks for the format the parser reads", () => {
    // Fill the template with itself: every field the parser needs must be there.
    for (const p of [research, advice]) {
      const format = p.slice(p.indexOf("OUTPUT, exactly this:"));
      const b = parseOpportunities(format);
      expect(b.headline).toBeTruthy();
      expect(b.read).toBeTruthy();
      expect(b.caveat).toBeTruthy();
      const [first] = b.items;
      for (const k of ["name", "ticker", "cls", "horizon", "thesis", "signals", "action", "target", "confirm", "kill"] as const) expect(first[k], k).toBeTruthy();
    }
  });
  it("only asks advice mode for levels", () => {
    expect(research).not.toMatch(/^(entry|stop|size):/m);
    expect(advice).toMatch(/^entry:/m);
    expect(advice).toMatch(/^stop:/m);
    expect(advice).toMatch(/^size:/m);
  });
  it("lets both modes say a price will fall, so a bearish view isn't filed as a Buy", () => {
    expect(research).toContain("Buy | Accumulate | Avoid | Watch");
    expect(advice).toContain("BUY | SELL | TRIM | HOLD");
    for (const p of [research, advice]) expect(p).toMatch(/yen to strengthen, USD\/JPY falls/);
  });
  it("asks for a wrong-if anyone can check", () => {
    for (const p of [research, advice]) expect(p).toMatch(/^kill: .*ONE thing a stranger could look up/m);
  });
  it("states the name limit the screen is built around", () => { expect(research).toContain(`${MAX_NAME} characters at most`); });
  it("carries the date and standing-idea rules in both modes", () => {
    for (const p of [research, advice]) {
      expect(p).toContain("Read CALENDAR first");
      expect(p).toContain("A monthly figure is");
      expect(p).toContain("LAST BRIEF");
      expect(p).toContain("Every signal ends with its source or date");
    }
  });
});

describe("what the brief must not say", () => {
  it("asks for silence about dropped ideas, and never for a reason in the read", () => {
    for (const p of [research, advice]) {
      expect(p).toContain("leave it out and do not mention it anywhere");
      expect(p).not.toContain("give the reason in READ");
      expect(p).not.toContain("what changed since the last brief");
    }
  });
  it("uses the desk's own words only to ban them: the model repeats the framing it is given", () => {
    for (const p of [research, advice]) for (const line of p.split("\n").filter((l) => /converg|standing/i.test(l))) expect(line).toMatch(/^- (?:No jargon|Never write about the brief itself)/);
  });
  it("lets the calendar and the prices settle what a headline muddles", () => {
    for (const p of [research, advice]) {
      expect(p).toContain("Say markets are closed only when CALENDAR says CLOSED");
      expect(p).toContain("the listed price is right");
      expect(p).toContain("An earlier brief is not a signal");
      expect(p).not.toContain("nothing has moved today");
    }
  });
  it("ties the name to the ticker", () => {
    for (const p of [research, advice]) expect(p).toContain('CL=F is "Crude oil", never "Oil producers"');
  });
});

describe("moversScoutPrompt", () => {
  it("dates the move to its session instead of calling it today's", () => {
    const p = moversScoutPrompt([{ ticker: "NWFL", name: "Norwood Financial", price: "31.20", changePct: "+8.10%", asOf: "2026-12-18" }]);
    expect(p).toContain("last US trading session (2026-12-18)");
    expect(p).toContain("- NWFL (Norwood Financial): +8.10%");
    expect(p).not.toMatch(/today/i);
  });
});
