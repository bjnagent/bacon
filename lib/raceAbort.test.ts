import { afterEach, describe, expect, it, vi } from "vitest";
import { raceAbort } from "./raceAbort";

afterEach(() => vi.useRealTimers());

describe("raceAbort", () => {
  it("returns the answer, or the fallback when the work fails", async () => {
    expect(await raceAbort(async () => 1, 1000, 0)).toBe(1);
    expect(await raceAbort(async () => { throw new Error("x"); }, 1000, 0)).toBe(0);
  });
  it("cancels work that outlasts the deadline", async () => {
    vi.useFakeTimers();
    let cancelled = false;
    const p = raceAbort((sig) => new Promise<number>((_, no) => sig.addEventListener("abort", () => { cancelled = true; no(new Error("aborted")); })), 2500, -1);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await p).toBe(-1);
    expect(cancelled).toBe(true);
  });
});
