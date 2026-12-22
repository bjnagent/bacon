import Anthropic from "@anthropic-ai/sdk";
import { meter, type AiMeta } from "./usage";
import { todayLine } from "./prompts";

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
  { type: "text" as const, text: system, cache_control: { type: "ephemeral" as const } },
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
  // timeout < the 300s Fluid-compute function ceiling so a hung upstream call
  // fails with a readable error instead of riding into the gateway timeout page.
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY!, timeout: 240_000, maxRetries: 1 });
  return client;
}

// Anthropic reports usage in two places depending on mode: `res.usage` on a
// non-streaming reply, and message_start (input/cache) + message_delta (output)
// on a stream. Both carry the same field names, so one shape reads both.
interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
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
    });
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
  return joinText(res.content);
}

// Streaming variant for chat — yields text deltas as they arrive.
export async function* askStream(
  system: string,
  messages: { role: "user" | "assistant"; content: string }[],
  useSearch = true,
  maxTokens = 1024,
  maxSearches?: number,
  meta?: AiMeta,
  model: string = MODEL,
): AsyncGenerator<string> {
  const t0 = Date.now();
  // Accumulated across the stream: message_start carries input/cache counts,
  // message_delta the running output count (and the final search tally).
  const acc = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, webSearches: 0 };
  let served = model;
  let ok = false;
  let refused = false;
  try {
    const stream = await getClient().messages.create({
      model,
      max_tokens: outputCap(model, maxTokens),
      system: cachedSystem(system),
      ...(thinkingFor(model) as object),
      messages,
      stream: true,
      ...(useSearch ? { tools: [searchTool(model, maxSearches)] } : {}),
    });
    for await (const ev of stream) {
      if (ev.type === "message_start") {
        const u = ev.message.usage as RawUsage | undefined;
        served = ev.message.model || model;
        acc.input = u?.input_tokens ?? 0;
        acc.cacheRead = u?.cache_read_input_tokens ?? 0;
        acc.cacheWrite = u?.cache_creation_input_tokens ?? 0;
      } else if (ev.type === "message_delta") {
        const u = ev.usage as RawUsage | undefined;
        if (u?.output_tokens != null) acc.output = u.output_tokens;
        if (ev.delta.stop_reason === "refusal") refused = true;
        if (u?.server_tool_use?.web_search_requests != null) acc.webSearches = u.server_tool_use.web_search_requests;
      } else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
        yield ev.delta.text;
      }
    }
    ok = !refused;
  } finally {
    // In `finally` so an aborted stream (client disconnect, deadline) still
    // meters the tokens already billed upstream.
    if (meta) meter({ ...meta, provider: "anthropic", model: served, usage: acc, ms: Date.now() - t0, ok });
  }
  if (refused) throw new RefusalError();
}
