import { NextResponse } from "next/server";
import { requireUser, isResponse, readJson, fail, badRequest } from "@/lib/api";
import { gate } from "@/lib/entitlements";
import { askStream, TruncatedError } from "@/lib/anthropic";
import { chatSystemPrompt } from "@/lib/prompts";
import { withinQuota } from "@/lib/quota";
import { swallowed } from "@/lib/log";
import { recordWriter } from "@/lib/supabase/records";
import { isUuid, normalizeHistory, sanitizeContext } from "@/components/chat/protocol";

export const maxDuration = 300;

/** Saved messages returned for a resume — enough to pick the thread back up. */
const RESUME_LIMIT = 40;

// GET: the most recent conversation — its id, messages, context and when it
// was last active — so the sheet can offer to pick up where the user left off.
export async function GET() {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;
  const { sb } = auth;

  const { data: latest, error } = await sb
    .from("chat_messages")
    .select("conversation_id")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    swallowed("chat: latest conversation", error);
    return fail(500, "Couldn't load your last conversation.");
  }
  if (!latest) return NextResponse.json({ conversationId: null, messages: [], context: null, updatedAt: null }, { headers: { "Cache-Control": "private, no-store" } });

  // Newest first so a long thread returns its latest turns, then back into order.
  const { data: rows } = await sb
    .from("chat_messages")
    .select("role,content,context,created_at")
    .eq("conversation_id", latest.conversation_id)
    .order("created_at", { ascending: false })
    .limit(RESUME_LIMIT);
  const ordered = (rows ?? []).slice().reverse();
  // A thread must open on a question, not on half of an exchange cut by the limit.
  while (ordered.length && ordered[0].role !== "user") ordered.shift();
  const last = ordered[ordered.length - 1];
  return NextResponse.json(
    {
      conversationId: latest.conversation_id,
      messages: ordered.map((r) => ({ role: r.role, content: r.content })),
      context: last?.context ?? null,
      updatedAt: last?.created_at ?? null,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

// POST: one streamed reply. Text deltas go to the client as they arrive; the
// exchange is saved once the reply completes.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (isResponse(auth)) return auth;
  const { sb, user } = auth;

  const body = await readJson<{ messages?: unknown; context?: unknown; conversationId?: unknown }>(req);
  if (!body) return badRequest();
  const messages = normalizeHistory(body.messages);
  if (!messages.length || messages[messages.length - 1].role !== "user") return badRequest("Ask a question to start the conversation.");
  const context = sanitizeContext(body.context);
  // conversation_id is a uuid column: an id we can't store would silently lose the thread.
  const conversationId = isUuid(body.conversationId) ? body.conversationId : crypto.randomUUID();

  // Daily anti-abuse cap first, then the monthly plan allowance — both after
  // validation, so a malformed request costs nothing.
  if (!(await withinQuota(sb))) return fail(429, "You've reached today's chat limit. It resets tomorrow.", { code: "daily_limit" });
  const g = await gate(sb, user, "chat");
  if (!g.ok) return g.response;

  const askedAt = new Date().toISOString();
  const question = messages[messages.length - 1].content;
  const stopped = new AbortController();
  const gen = askStream(chatSystemPrompt(context), messages, true, 1024, 5, { route: "chat", userId: user.id }, undefined, { signal: stopped.signal, whole: true });
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let full = "";
      try {
        for await (const chunk of gen) {
          full += chunk;
          controller.enqueue(encoder.encode(chunk));
        }
      } catch (err) {
        if (stopped.signal.aborted) return;
        swallowed("chat: stream", err);
        // The client recognises this marker, says the reply was cut off and
        // shows a retry; the reason stays in our logs.
        controller.enqueue(encoder.encode("\n\n[error: stream failed]"));
        // Not saved: half an answer must not be resumed later as if it were
        // finished, and the question would be saved twice when it is retried.
        await (err instanceof TruncatedError ? g.refundUnusable(full) : g.refund());
        controller.close();
        return;
      }
      // Stopped by the reader: what they read was paid for, and it isn't a finished exchange.
      if (stopped.signal.aborted) return;
      if (!full.trim()) await g.refund();
      else {
        const { error } = await recordWriter(sb).from("chat_messages").insert([
          { user_id: user.id, conversation_id: conversationId, role: "user", content: question, context, created_at: askedAt },
          // Its own timestamp, so the pair can never sort out of order on resume.
          { user_id: user.id, conversation_id: conversationId, role: "assistant", content: full, context, created_at: new Date().toISOString() },
        ]);
        if (error) swallowed("chat: save exchange", error);
      }
      controller.close();
    },
    // The reader stopped or went away: end the request, so nobody pays for
    // tokens nobody reads. The unit isn't given back; the model had started.
    cancel() { stopped.abort(); },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Conversation-Id": conversationId,
      ...(g.remaining != null ? { "X-Remaining": String(g.remaining) } : {}),
    },
  });
}
