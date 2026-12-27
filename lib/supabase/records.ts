import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "./admin";

/**
 * The client that writes the records a member may read but never write directly:
 * calls, briefs, reports, and the rows a plan limits (names, themes, properties).
 *
 * Every member holds a database token, so whatever that token may write, they may
 * write, with any contents: a graded call, or a "report" that is then served to
 * everyone who opens the same name. The database therefore only takes these from
 * the server. RLS does not apply to this client, so the caller must set `user_id`
 * itself, or have read the row through the member's own client first.
 *
 * Without the service key (local development) the member's client is used.
 */
export function recordWriter(sb: SupabaseClient): SupabaseClient {
  return process.env.SUPABASE_SERVICE_ROLE_KEY ? createAdminClient() : sb;
}
