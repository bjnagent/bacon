import { describe, it, expect, beforeEach, vi } from "vitest";

const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after }));
import { textStreamResponse } from "./streamRoute";

async function* good(): AsyncGenerator<string> { yield "a"; yield "b"; yield "c"; }
async function* bad(): AsyncGenerator<string> { yield "a"; throw new Error("boom"); }

type Seen = { full: string; ok: boolean; err?: unknown };
beforeEach(() => after.mockClear());

describe("textStreamResponse", () => {
  it("streams the full text and reports ok=true on clean completion", async () => {
    let seen: Seen | null = null;
    const res = textStreamResponse(good(), async (full, ok) => { seen = { full, ok }; });
    const text = await res.text();
    expect(text).toBe("abc");
    expect(seen).toEqual({ full: "abc", ok: true });
  });

  it("reports ok=false and why when the stream errors mid-flight (so callers skip persisting)", async () => {
    let seen: Seen | null = null;
    const res = textStreamResponse(bad(), async (full, ok, err) => { seen = { full, ok, err }; });
    const text = await res.text();
    expect(text).toContain("a");
    expect(text).toContain("[error:");
    expect(seen!).toMatchObject({ full: "a", ok: false, err: expect.objectContaining({ message: "boom" }) });
  });

  it("finishes the run for a reader who leaves, and asks the platform to wait for it", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    async function* slow(): AsyncGenerator<string> { yield "verdict "; await gate; yield "and the rest"; }
    const seen = vi.fn(async () => {});
    const res = textStreamResponse(slow(), seen);
    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();
    release();
    // What Next runs once the response is over, however it ended.
    await after.mock.calls[0][0]();
    expect(seen.mock.calls).toEqual([["verdict and the rest", true, undefined]]);
  });
});
