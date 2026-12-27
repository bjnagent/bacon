import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { meter } = vi.hoisted(() => ({ meter: vi.fn() }));
vi.mock("./usage", () => ({ meter }));
import { askGemini } from "./gemini";

beforeEach(() => vi.stubEnv("GEMINI_API_KEY", "k"));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); meter.mockReset(); });

const answer = (extra: object) => vi.stubGlobal("fetch", vi.fn(async () => Response.json({
  candidates: [{ content: { parts: [{ text: "hello" }] }, ...("candidate" in extra ? extra.candidate as object : {}) }],
  usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 }, ...extra,
})));

describe("askGemini", () => {
  it("records the model that answered and how many searches it ran", async () => {
    answer({ modelVersion: "gemini-3.5-flash-lite", candidate: { groundingMetadata: { webSearchQueries: ["a", "b", "c"] } } });
    expect(await askGemini("s", [{ role: "user", content: "q" }], true, 100, { route: "watch" })).toBe("hello");
    expect(meter).toHaveBeenCalledWith(expect.objectContaining({ model: "gemini-3.5-flash-lite", usage: expect.objectContaining({ webSearches: 3 }) }));
  });
});
