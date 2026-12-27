import { describe, expect, it, vi } from "vitest";
import { guessClass, savePicks, type Saved } from "./steps";

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

describe("guessClass", () => {
  it("reads the class from the symbol's shape", () => {
    expect(guessClass("EURUSD=X")).toBe("FX / Currency pair");
    expect(guessClass("ETH-USD")).toBe("Crypto");
    expect(guessClass("SPY")).toBe("ETF / Fund");
    expect(guessClass("BRK.B")).toBe("Equity / Stock");
  });
});

describe("savePicks", () => {
  const io = (over: Partial<Parameters<typeof savePicks<string>>[2]> = {}) => ({
    key: (x: string) => x.toLowerCase(), add: vi.fn(async (x: string): Promise<string | null> => `id-${x}`), remove: vi.fn(async () => {}), ...over,
  });

  it("saves everything, counting duplicates as saved", async () => {
    const saved: Saved = new Map();
    const r = await savePicks(["a", "b", "c"], saved, io({ add: async (x) => { if (x === "b") throw new HttpError(409, "Already added"); return x; } }));
    expect(r).toEqual({ limit: null, error: null });
    expect([...saved]).toEqual([["a", "a"], ["b", null], ["c", "c"]]);
  });

  it("removes what was unticked since, before adding, and saves nothing twice", async () => {
    const saved: Saved = new Map([["a", "id-a"], ["b", "id-b"]]);
    const order: string[] = [];
    await savePicks(["A", "c"], saved, io({ add: async (x) => { order.push(`add ${x}`); return x; }, remove: async (id) => { order.push(`remove ${id}`); } }));
    expect(order).toEqual(["remove id-b", "add c"]);
    expect([...saved.keys()]).toEqual(["a", "c"]);
  });

  it("leaves alone a name that was followed before this visit", async () => {
    const x = io();
    await savePicks([], new Map([["a", null]]), x);
    expect(x.remove).not.toHaveBeenCalled();
  });

  it("stops at the plan cap and reports it", async () => {
    const saved: Saved = new Map();
    const add = vi.fn(async (x: string) => { if (x === "b") throw new HttpError(402, "You're tracking 5 of 5 names on Free."); return x; });
    const r = await savePicks(["a", "b", "c"], saved, io({ add }));
    expect(r.limit).toMatch(/5 of 5/);
    expect(r.error).toBeNull();
    expect([...saved.keys()]).toEqual(["a"]);
    expect(add).toHaveBeenCalledTimes(2); // never tried "c"
  });

  it("stops on any other error so it can be retried", async () => {
    const saved: Saved = new Map([["z", "id-z"]]);
    const r = await savePicks(["a"], saved, io({ remove: async () => { throw new HttpError(500, "Couldn't remove that. Try again."); } }));
    expect(r.error).toMatch(/Try again/);
    expect([...saved.keys()]).toEqual(["z"]);
  });
});
