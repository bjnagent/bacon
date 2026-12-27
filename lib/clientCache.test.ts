import { afterEach, describe, expect, it, vi } from "vitest";
import { cachedJson, peekJson } from "./clientCache";

afterEach(() => vi.unstubAllGlobals());
const answer = (res: () => Promise<Response>) => vi.stubGlobal("fetch", vi.fn(res));

describe("cachedJson", () => {
  it("reports a crash as ours, and doesn't keep it", async () => {
    answer(async () => new Response("Internal Server Error", { status: 500 }));
    expect(await cachedJson("/api/crash")).toEqual({ error: "Something went wrong on our side. Try again." });
    expect(peekJson("/api/crash")).toBeUndefined();
  });
  it("throws when the request never got through", async () => {
    answer(async () => { throw new TypeError("Failed to fetch"); });
    await expect(cachedJson("/api/offline")).rejects.toThrow("Failed to fetch");
  });
  it("throws when the connection drops halfway through a good answer", async () => {
    answer(async () => new Response('{"items":[', { status: 200 }));
    await expect(cachedJson("/api/dropped")).rejects.toThrow();
  });
});
