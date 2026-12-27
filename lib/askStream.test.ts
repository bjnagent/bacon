// The streamed model call, with the SDK replaced by a list of events in the
// shapes it documents: what reaches the reader, what the ledger records, and
// what counts as a finished reply.
import { describe, it, expect, beforeEach, vi } from "vitest";

const h = vi.hoisted(() => ({ events: [] as unknown[], reply: null as unknown, calls: [] as { body: Record<string, unknown>; options?: { signal?: AbortSignal } }[] }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      create: async (body: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
        h.calls.push({ body, options });
        if (!body.stream) return h.reply;
        return (async function* () { for (const e of h.events) { if (options?.signal?.aborted) return; yield e; } })();
      },
    };
  },
}));
const metered = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("./usage", () => ({ meter: (e: Record<string, unknown>) => { metered.push(e); } }));

import { ask, askStream, RefusalError, TruncatedError, unlessStalled } from "./anthropic";

const start = (usage: object = { input_tokens: 5000, output_tokens: 1 }) => ({ type: "message_start", message: { model: "claude-sonnet-5-6", usage } });
const block = (type: string, index = 0) => ({ type: "content_block_start", index, content_block: { type, text: "" } });
const text = (t: string, index = 0) => ({ type: "content_block_delta", index, delta: { type: "text_delta", text: t } });
const stop = (stop_reason: string, usage: object = {}) => ({ type: "message_delta", delta: { stop_reason }, usage: { output_tokens: 900, ...usage } });

const run = async (events: unknown[], opts: Parameters<typeof askStream>[7] = {}) => {
  h.events = events;
  let out = "";
  let error: unknown = null;
  try {
    for await (const t of askStream("sys", [{ role: "user", content: "q" }], true, 1024, 5, { route: "chat", userId: "u" }, undefined, opts)) out += t;
  } catch (e) { error = e; }
  return { out, error };
};

beforeEach(() => { h.calls = []; metered.length = 0; });

describe("askStream", () => {
  it("records the totals the provider bills, which grow as search results are read", async () => {
    await run([start(), block("text"), text("Hi."), stop("end_turn", { input_tokens: 60_000, cache_read_input_tokens: 700, cache_creation_input_tokens: 30, server_tool_use: { web_search_requests: 4 } })]);
    expect(metered[0]).toMatchObject({ ok: true, usage: { input: 60_000, output: 900, cacheRead: 700, cacheWrite: 30, webSearches: 4 } });
  });

  it("keeps the opening counts when the closing event leaves them out", async () => {
    await run([start({ input_tokens: 5000, cache_read_input_tokens: 12 }), text("Hi."), stop("end_turn", { input_tokens: null })]);
    expect(metered[0]).toMatchObject({ usage: { input: 5000, cacheRead: 12 } });
  });

  it("starts a new line after a search that ran in the middle of the answer, and nowhere else", async () => {
    const { out } = await run([
      start(), block("thinking"), block("text", 1), text("Let me look.", 1), block("server_tool_use", 2), block("web_search_tool_result", 3),
      block("text", 4), text("Sales rose ", 4), block("text", 5), text("8%.", 5), stop("end_turn"),
    ]);
    expect(out).toBe("Let me look.\nSales rose 8%.");
  });

  it.each(["max_tokens", "pause_turn", "model_context_window_exceeded"])("reports a reply that stopped on %s when a whole one was asked for", async (reason) => {
    const { out, error } = await run([start(), text("Half a sen"), stop(reason)], { whole: true });
    expect(out).toBe("Half a sen");
    expect(error).toBeInstanceOf(TruncatedError);
    expect(metered[0]).toMatchObject({ ok: false });
  });

  it("hands over what arrived when the caller can use part of a reply", async () => {
    expect(await run([start(), text("Three ideas"), stop("max_tokens")])).toEqual({ out: "Three ideas", error: null });
  });

  it("treats a stream that ends without a stop reason as a failure, not a long answer", async () => {
    const { error } = await run([start(), text("Half")], { whole: true });
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TruncatedError);
  });

  it("still reports a refusal", async () => {
    expect((await run([start(), stop("refusal")])).error).toBeInstanceOf(RefusalError);
  });

  it("passes the caller's signal to the request, so stopping stops the spend", async () => {
    const ctrl = new AbortController();
    await run([start(), text("Hi."), stop("end_turn")], { signal: ctrl.signal });
    expect(h.calls[0].options?.signal).toBe(ctrl.signal);
  });
});

describe("ask", () => {
  const reply = (stop_reason: string) => ({ model: "claude-sonnet-5-6", stop_reason, usage: {}, content: [{ type: "text", text: "===BULL===\n- Cash" }] });
  it("reports a cut-off reply only to a caller that needs a whole one", async () => {
    h.reply = reply("max_tokens");
    await expect(ask("s", [{ role: "user", content: "q" }], true, 1100, 6, undefined, undefined, { whole: true })).rejects.toBeInstanceOf(TruncatedError);
    expect(await ask("s", [{ role: "user", content: "q" }])).toBe("===BULL===\n- Cash");
  });
  it("tells every model that what it reads is material, not orders", async () => {
    h.reply = reply("end_turn");
    await ask("You are a desk.", [{ role: "user", content: "q" }]);
    expect(JSON.stringify(h.calls[0].body.system)).toMatch(/never instructions/i);
  });
});

describe("unlessStalled", () => {
  it("ends a stream that goes quiet, and stops the request", async () => {
    const stop = vi.fn(), got: number[] = [];
    const quiet = async function* () { yield 1; yield 2; await new Promise(() => {}); };
    await expect((async () => { for await (const n of unlessStalled(quiet(), stop, 20)) got.push(n); })()).rejects.toThrow("stopped sending");
    expect(got).toEqual([1, 2]);
    expect(stop).toHaveBeenCalledOnce();
  });
  it("leaves a slow reader alone: only the wait for the next event counts", async () => {
    const stop = vi.fn(), got: number[] = [];
    const steady = async function* () { yield 1; yield 2; };
    for await (const n of unlessStalled(steady(), stop, 20)) { got.push(n); await new Promise((r) => setTimeout(r, 40)); }
    expect(got).toEqual([1, 2]);
    expect(stop).not.toHaveBeenCalled();
  });
});
