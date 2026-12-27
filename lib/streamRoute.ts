import { after } from "next/server";

/**
 * Turn an async text generator into a streamed plain-text Response, so words
 * appear as they are written instead of after the whole generation.
 *
 * `onDone` runs after the last chunk (e.g. to save the result) and always sees
 * the whole run: someone who closes the page stops reading, not the work. It is
 * already paid for, so it is finished and saved for when they come back.
 */
export function textStreamResponse(
  gen: AsyncGenerator<string>,
  // `ok` is false, with the reason, when the run failed part-way, so callers can
  // skip saving a truncated result (a network blip at opportunity 3 of 5 must
  // not save a half-brief). Errors in here never break the already-sent stream.
  onDone?: (full: string, ok: boolean, err?: unknown) => Promise<void>
): Response {
  const encoder = new TextEncoder();
  let gone = false;
  let finished: Promise<void> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (text: string) => { if (!gone) controller.enqueue(encoder.encode(text)); };
      finished = (async () => {
        let full = "";
        let ok = true;
        let failure: unknown;
        try {
          for await (const chunk of gen) {
            full += chunk;
            send(chunk);
          }
        } catch (err) {
          ok = false;
          failure = err;
          // The raw provider message (auth failures, model ids, quota text) goes
          // to the server log, not the client: the browser only needs to know the
          // stream broke, and apiStream turns this marker into a friendly error.
          console.error("[stream] upstream failed:", err instanceof Error ? err.message : err);
          send("\n\n[error: upstream_failed]");
        }
        try { await onDone?.(full, ok, failure); } catch { /* persistence is best-effort */ }
        if (!gone) controller.close();
      })();
    },
    cancel() { gone = true; },
  });
  // Without this the platform may freeze the function as soon as the reader leaves.
  after(() => finished);
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
