import { describe, expect, it } from "vitest";
import { briefContext, chatStarters, deriveContext } from "./chatContext";
import type { Idea } from "./marketTypes";

const idea = (name: string, symbol: string | null, over: Partial<Idea> = {}): Idea => ({
  id: name, name, symbol, ticker: symbol ?? "", cls: "", horizon: "", verb: "Accumulate", hook: "", thesis: "Ships take the long way round.",
  signals: [], target: "", confirm: "", kill: "The route reopens.", status: "new", firstFlagged: null, run: 1, ...over,
} as Idea);

describe("asking from Today", () => {
  const ctx = briefContext({ headline: "Shipping got tighter", read: "Rates rose.", items: [idea("Compliance deadlines", null), idea("Frontline", "FRO")] });

  it("lets Bacon answer from the brief the reader is looking at", () => {
    expect(ctx.notes).toContain("Shipping got tighter");
    expect(ctx.notes).toContain("- Frontline (FRO): Accumulate. Ships take the long way round. Wrong if: The route reopens.");
  });
  it("suggests a question about something with a price before a theme", () => {
    expect(chatStarters(ctx)[1]).toBe("Frontline: what could go wrong?");
  });
  it("stays within what the chat accepts, however long the brief", () => {
    const long = Array.from({ length: 40 }, (_, i) => idea(`Name ${i}`, "X", { thesis: "word ".repeat(200) }));
    expect(briefContext({ headline: "h", read: "r", items: long }).notes!.length).toBeLessThanOrEqual(5800);
  });
  it("is an ordinary chat when there is no brief", () => {
    for (const none of [null, undefined, { headline: "", read: "", items: [] }]) expect(briefContext(none)).toEqual({ kind: "general", title: "Ask Bacon" });
    expect(chatStarters(briefContext(null))).toHaveLength(3);
  });
});

describe("asking from elsewhere", () => {
  it("is about what's on screen", () => {
    expect(deriveContext("analyze", { asset: "nke", cls: "Equity / Stock" }, null)).toMatchObject({ kind: "asset", title: "NKE" });
    expect(deriveContext("radar", null, [{ asset: "NKE" }])).toMatchObject({ kind: "radar", sub: "1 name" });
    expect(deriveContext("radar", null, [])).toMatchObject({ kind: "general" });
  });
});
