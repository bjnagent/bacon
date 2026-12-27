import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "./admin";

/**
 * The client that writes a member's rows. A member reads their own, and removes
 * some of them, with their own token; everything written goes through the server.
 *
 * Every member holds a database token, so whatever that token may write, they may
 * write, with any contents and in any amount: a graded call, a "report" that is
 * then served to everyone who opens the same name, or a million rows. The database
 * therefore only takes writes from the server, which checks and limits them. RLS does not apply to this client, so the caller must set `user_id`
 * itself, or have read the row through the member's own client first.
 *
 * Without the service key (local development) the member's client is used.
 */
export function recordWriter(sb: SupabaseClient): SupabaseClient {
  return process.env.SUPABASE_SERVICE_ROLE_KEY ? createAdminClient() : sb;
}
