// Did this session begin with an emailed link, and lately? That is what lets
// someone choose a new password without the old one: the inbox has just proved
// who they are. A session left open for days proves nothing.
//
// Supabase signs how and when each session began into its token (`amr`).

const EMAILED = new Set(["otp", "magiclink", "recovery", "email/signup", "invite", "email_change"]);
const HOUR_S = 3600;

export function openedLinkRecently(claims: { amr?: unknown } | null | undefined, now = Date.now()): boolean {
  const amr = Array.isArray(claims?.amr) ? (claims.amr as { method?: string; timestamp?: number }[]) : [];
  return amr.some((a) => EMAILED.has(a.method ?? "") && (a.timestamp ?? 0) > now / 1000 - HOUR_S);
}
