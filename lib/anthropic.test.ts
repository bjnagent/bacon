import { describe, it, expect } from "vitest";
import { joinText, thinkingFor, outputCap, MODEL, BULK_MODEL } from "./anthropic";

describe("model defaults", () => {
  it("run on the current Sonnet and Haiku unless pinned by env", () => {
    if (!process.env.BACON_MODEL) expect(MODEL).toBe("claude-sonnet-5-6");
    if (!process.env.BACON_BULK_MODEL) expect(BULK_MODEL).toBe("claude-haiku-5-5");
  });
});

describe("thinkingFor — the thinking-off spelling each model accepts", () => {
  it("Sonnet 5.5: between_tools (disabled is a 400), effort high or below, no other thinking field", () => {
    const k = thinkingFor("claude-sonnet-5-5");
    expect(k.thinking).toEqual({ type: "between_tools" });
    expect(["low", "medium", "high"]).toContain(k.output_config?.effort);
  });
  it("Haiku 5.5: disabled, with an explicit effort of high or below", () => {
    const k = thinkingFor("claude-haiku-5-5");
    expect(k.thinking).toEqual({ type: "disabled" });
    expect(["low", "medium", "high"]).toContain(k.output_config?.effort);
  });
  it("never sends a thinking field to a model that can't stop thinking", () => {
    for (const m of ["claude-sonnet-5-6", "claude-opus-5-6", "claude-opus-5-5", "claude-fable-5-1", "claude-fable-5-2"]) {
      expect(thinkingFor(m)).toEqual({ output_config: { effort: "low" } });
    }
  });
  it("older generations keep their forms", () => {
    expect(thinkingFor("claude-sonnet-5").thinking).toEqual({ type: "disabled" });
    expect(thinkingFor("claude-sonnet-4-6").thinking).toEqual({ type: "disabled" });
    expect(thinkingFor("claude-haiku-4-5")).toEqual({});
  });
});

describe("outputCap", () => {
  it("leaves room to think on top of the answer when thinking can't be turned off", () => {
    expect(outputCap("claude-sonnet-5-6", 1024)).toBeGreaterThanOrEqual(1024 + 2048);
    expect(outputCap("claude-sonnet-5-6", 16)).toBeGreaterThan(1024);
  });
  it("scales caps for Haiku 5.5's larger token counts", () => {
    expect(outputCap("claude-haiku-5-5", 1800)).toBe(2340);
    expect(outputCap("claude-sonnet-5-5", 1800)).toBe(1800);
  });
});

describe("joinText", () => {
  const text = (t: string) => ({ type: "text", text: t });
  // One cited sentence arrives as three text blocks. Joined with newlines, a
  // fifth of stored signal lists had a break in the middle of a sentence.
  it("keeps a sentence split by citations on one line", () => {
    expect(joinText([text("Copper stocks "), text("fell 4% in the week to Dec 18"), text(", per the LME.")])).toBe("Copper stocks fell 4% in the week to Dec 18, per the LME.");
  });
  it("breaks where a search ran between two pieces of text", () => {
    expect(joinText([text("I'll check."), { type: "server_tool_use" }, { type: "web_search_tool_result" }, text("===HEADLINE===\nFreight is tight.")])).toBe("I'll check.\n===HEADLINE===\nFreight is tight.");
  });
  it("is empty for a reply with no text", () => { expect(joinText([{ type: "server_tool_use" }])).toBe(""); });
});
