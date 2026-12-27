import Anthropic from "@anthropic-ai/sdk";
import { meter, type AiMeta } from "./usage";
import { DATA_LINE, todayLine } from "./prompts";

// User-facing work: analyze, chat, debate, personas. BACON_MODEL overrides it,
// which is worth knowing before trusting this line: a stale value in production
// once silently won over every change made here. It is unset now; keep it so.
export const MODEL = process.env.BACON_MODEL ?? "claude-sonnet-5-6";

/**
 * Bulk background work: the nightly brief and the kill-condition watch. Nobody
 * is waiting on these and their output is a delimited format, not prose, so
 * they do not need the frontier model.
 *
 * This is a SEPARATE variable on purpose. Routing them through BACON_MODEL would
 * make the expensive half of the bill hostage to a single env var that is
 * already set to something else — the exact way the last model change failed to
 * take effect.
 */
export const BULK_MODEL = process.env.BACON_BULK_MODEL ?? "claude-haiku-5-5";

/**
 * Capability is derived from the model, not assumed, because the request fields
 * that are valid differ by generation and a wrong one is a 400:
 *
 *  - `web_search_20260209` (dynamic filtering) needs Sonnet 4.6+ or Opus 4.6+.
 *    Haiku (4.5 and 5.5) takes the basic `web_search_20250305`.
 */
const dynamicSearch = (model: string) => /(sonnet-(4-6|5)|opus-)/.test(model);

type Effort = "low" | "medium" | "high";

/** Models whose thinking is always on: the field is left out, effort is the only dial. */
const alwaysThinks = (model: string) => /(sonnet-5-6|opus-5-[56]|fable-|mythos-)/.test(model);

/**
 * How little thinking each model can be asked for. Every call here wants a
 * fast, formatted answer, not deliberation, so the aim everywhere is "thinking
 * off" — but each generation spells that differently, and the wrong spelling
 * is rejected:
 *
 *  - Sonnet 5.6, Opus 5.5 / 5.6, Fable, Mythos: thinking can't be turned off at
 *    all, and saying so is a 400; the lowest effort is the closest equivalent.
 *  - Sonnet 5.5: `disabled` is a 400; `between_tools` is its thinking-off
 *    setting, valid only at effort `high` or below and with no other field.
 *  - Haiku 5.5: thinking is ON by default (effort default `medium`); `disabled`
 *    is accepted at `high` or below.
 *  - Sonnet 4.6 / 5, Opus 4.6–5: `disabled`.
 *  - Haiku 4.5 and older: no thinking unless asked, so the field is omitted.
 *
 * Effort is set explicitly rather than left to defaults, which differ by model.
 */
export function thinkingFor(model: string): { thinking?: { type: string }; output_config?: { effort: Effort } } {
  const effort = (e: Effort) => ({ output_config: { effort: e } });
  if (alwaysThinks(model)) return effort("low");
  if (/sonnet-5-5/.test(model)) return { thinking: { type: "between_tools" }, ...effort("high") };
  if (/haiku-5-5/.test(model)) return { thinking: { type: "disabled" }, ...effort("medium") };
  if (/(sonnet-(4-6|5)|opus-)/.test(model)) return { thinking: { type: "disabled" } };
  return {};
}

/** Room for the thinking a model does before it writes; it counts against `max_tokens`. */
const THINKING_ROOM = 2048;

/**
 * The routes cap the ANSWER; this turns that into what the model must be given
 * so the answer isn't cut off mid-item.
 *
 *  - Haiku 5.5 counts the same text as ~30% more tokens than the model the caps
 *    were tuned on.
 *  - Models that always think spend some of the cap before the first word. It is
 *    a ceiling, not a target: unused room costs nothing.
 */
export const outputCap = (model: string, n: number) =>
  alwaysThinks(model) ? n + THINKING_ROOM : /haiku-5-5/.test(model) ? Math.ceil(n * 1.3) : n;

/**
 * The 5.5 and later models run safety classifiers that can decline a request: HTTP 200,
 * `stop_reason: "refusal"`, and little or no text. Treated as a failure so the
 * route refunds the allowance and shows an error, instead of saving an empty
 * analysis as if it had succeeded.
 */
export class RefusalError extends Error {
  constructor() { super("The model declined this request — try rephrasing it."); this.name = "RefusalError"; }
}

/** Stopped by a limit, not because the answer was done: the output cap, a paused search loop, a full context. */
const CUT_SHORT = new Set(["max_tokens", "pause_turn", "model_context_window_exceeded"]);

export class TruncatedError extends Error {
  /** What had been written by then. */
  constructor(readonly text = "") { super("The reply was cut off before it finished."); this.name = "TruncatedError"; }
}

export interface AskOptions {
  /** Aborting it ends the request upstream, and with it the spend. */
  signal?: AbortSignal;
  /**
   * Throw TruncatedError for a reply that was cut short. For answers that are
   * no use without their ending, such as a report with no verdict. The brief
   * leaves it off: its parser keeps the ideas that were finished.
   */
  whole?: boolean;
}

/**
 * The stable half of every request. The system prompt is the only part that
 * repeats — messages carry the per-call payload — so the breakpoint belongs
 * here and not on the last block.
 *
 * Below the ~1024-token minimum a prefix silently isn't cached, which is most
 * of these prompts. Only the brief's is long enough to qualify today; the rest
 * cost nothing to mark and start paying off if they grow.
 */
const cachedSystem = (system: string) => [
  { type: "text" as const, text: `${system}\n\n${DATA_LINE}`, cache_control: { type: "ephemeral" as const } },
  // The date goes AFTER the breakpoint, deliberately. It changes every day; the
  // prompt above does not. Putting it in the cached block would invalidate the
  // prefix daily for no reason, and putting it in each prompt would mean a new
  // route could forget it — which is exactly how a Nike analysis came back with
  // 2025 figures.
  { type: "text" as const, text: todayLine() },
];

/**
 * `web_search_20260209` filters result content dynamically rather than feeding
 * every hit back verbatim. That matters more here than almost anywhere: results
 * are re-read on each turn of the search loop, and the ledger showed a single
 * extra search costing roughly 32,000 input tokens on the daily brief.
 */
const searchTool = (model: string, maxSearches?: number) => ({
  type: (dynamicSearch(model) ? "web_search_20260209" : "web_search_20250305") as
    "web_search_20260209" | "web_search_20250305",
  name: "web_search" as const,
  // max_uses bounds the search loop — it's what keeps latency and search spend
  // predictable; an uncapped loop can run for minutes. It also bounds OUTPUT
  // now: the dynamic-filtering tool runs code per turn, and the ledger showed
  // brief output rising 2,105 -> 3,712 tokens when it was adopted. Output bills
  // at 5x input, so turns are the expensive axis, not the search fee.
  ...(maxSearches ? { max_uses: maxSearches } : {}),
});

// Lazily construct the client so importing this module (e.g. during `next build`,
// when route handlers are traced) never throws on a missing key. The key is only
// required when an AI call actually runs, at request time, on the server.
let client: Anthropic | null = null;
function getClient(): Anthropic {
  // Both tries fit inside the 300 s a function may run, so a hung call ends in an
  // error the route can answer (and refund) instead of the function being killed.
  // The slowest call on the ledger took 65 s.
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY!, timeout: 130_000, maxRetries: 1 });
  return client;
}

// Anthropic reports usage in two places depending on mode: `res.usage` on a
// non-streaming reply, and message_start + message_delta on a stream, where the
// later figures are running totals. All carry the same field names, so one
// shape reads them all.
interface RawUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number } | null;
}

/**
 * One reply from its content blocks.
 *
 * With web search on, every citation starts a new text block, so a single
 * sentence arrives in several. Joining them all with a newline put line breaks
 * in the middle of a fifth of the brief's sentences. Neighbouring text blocks
 * are one run of text and join with nothing; only a search in between is a real
 * break.
 */
export function joinText(content: readonly { type: string; text?: string }[]): string {
  let out = "", broken = false;
  for (const b of content) {
    if (b.type !== "text") { broken = true; continue; }
    if (broken && out && !out.endsWith("\n")) out += "\n";
    out += b.text ?? "";
    broken = false;
  }
  return out.trim();
}

export async function ask(
  system: string,
  messages: { role: "user" | "assistant"; content: string }[],
  useSearch = true,
  maxTokens = 1100,
  maxSearches?: number,
  meta?: AiMeta,
  model: string = MODEL,
  opts: AskOptions = {},
): Promise<string> {
  const t0 = Date.now();
  let res;
  try {
    res = await getClient().messages.create({
      model,
      max_tokens: outputCap(model, maxTokens),
      system: cachedSystem(system),
      ...(thinkingFor(model) as object),
      messages,
      ...(useSearch ? { tools: [searchTool(model, maxSearches)] } : {}),
    }, { signal: opts.signal });
  } catch (err) {
    // Record the failure so the console shows error rate, not just spend.
    if (meta) meter({ ...meta, provider: "anthropic", model, usage: { input: 0, output: 0 }, ms: Date.now() - t0, ok: false });
    throw err;
  }
  if (meta) {
    const u = res.usage as RawUsage | undefined;
    meter({
      ...meta,
      provider: "anthropic",
      model: res.model || model,
      usage: {
        input: u?.input_tokens ?? 0,
        output: u?.output_tokens ?? 0,
        cacheRead: u?.cache_read_input_tokens ?? 0,
        cacheWrite: u?.cache_creation_input_tokens ?? 0,
        webSearches: u?.server_tool_use?.web_search_requests ?? 0,
      },
      ms: Date.now() - t0,
    });
  }
  if (res.stop_reason === "refusal") throw new RefusalError();
  if (opts.whole && CUT_SHORT.has(res.stop_reason ?? "")) throw new TruncatedError(joinText(res.content));
  return joinText(res.content);
}

/** Longer than any search or thinking pause. Once a stream has opened, the client's own timeout no longer applies. */
const STALL_MS = 90_000;

/** The same events, or an error if nothing arrives for `ms`. */
export async function* unlessStalled<T>(events: AsyncIterable<T>, stop: () => void, ms = STALL_MS): AsyncGenerator<T> {
  const it = events[Symbol.asyncIterator]();
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new Error("The model stopped sending.")); stop(); }, ms); });
    // The clock stops before the event is handed on: a slow reader is not a stall.
    const next = await Promise.race([it.next(), stalled]).finally(() => clearTimeout(timer));
    if (next.done) return;
    yield next.value;
  }
}

// Streaming variant: yields text deltas as they arrive.
export async function* askStream(
  system: string,
  messages: { role: "user" | "assistant"; content: string }[],
  useSearch = true,
  maxTokens = 1024,
  maxSearches?: number,
  meta?: AiMeta,
  model: string = MODEL,
  opts: AskOptions = {},
): AsyncGenerator<string> {
  const t0 = Date.now();
  const acc = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, webSearches: 0 };
  // The input side is counted again at the end of the message: every search
  // result the model read is in that total and not in the opening one.
  const count = (u: RawUsage | null | undefined) => {
    acc.input = u?.input_tokens ?? acc.input;
    acc.output = u?.output_tokens ?? acc.output;
    acc.cacheRead = u?.cache_read_input_tokens ?? acc.cacheRead;
    acc.cacheWrite = u?.cache_creation_input_tokens ?? acc.cacheWrite;
    acc.webSearches = u?.server_tool_use?.web_search_requests ?? acc.webSearches;
  };
  let served = model;
  let ok = false;
  let stopped: string | null = null;
  // The same rule as joinText: a search between two pieces of text is a break.
  let last = "", broken = false;
  try {
    const stream = await getClient().messages.create({
      model,
      max_tokens: outputCap(model, maxTokens),
      system: cachedSystem(system),
      ...(thinkingFor(model) as object),
      messages,
      stream: true,
      ...(useSearch ? { tools: [searchTool(model, maxSearches)] } : {}),
    }, { signal: opts.signal });
    for await (const ev of unlessStalled(stream, () => stream.controller.abort())) {
      if (ev.type === "message_start") {
        served = ev.message.model || model;
        count(ev.message.usage);
      } else if (ev.type === "message_delta") {
        count(ev.usage);
        stopped = ev.delta.stop_reason ?? stopped;
      } else if (ev.type === "content_block_start") {
        if (ev.content_block.type !== "text") broken = true;
      } else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta" && ev.delta.text) {
        if (broken && last && !last.endsWith("\n")) yield "\n";
        broken = false;
        last = ev.delta.text;
        yield last;
      }
    }
    if (stopped === "refusal") throw new RefusalError();
    if (opts.whole && CUT_SHORT.has(stopped ?? "")) throw new TruncatedError();
    // A dropped connection just ends the stream; nothing else says it wasn't the end.
    if (opts.whole && !stopped) throw new Error("The stream ended before the reply did.");
    ok = true;
  } finally {
    // In `finally` so an aborted stream (client disconnect, deadline) still
    // meters the tokens already billed upstream.
    if (meta) meter({ ...meta, provider: "anthropic", model: served, usage: acc, ms: Date.now() - t0, ok });
  }
}
