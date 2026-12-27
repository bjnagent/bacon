import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safeNext";

// token_hash verification (verifyOtp). Unlike the PKCE code flow, this needs no
// code_verifier cookie, so it works across browsers and devices (a link opened
// in Mail on the phone after asking from the laptop) and with links minted by
// the admin API (scripts/magic-link.mjs). Point the Supabase email templates at:
//
//   Magic link:      {{ .SiteURL }}/api/auth/confirm?token_hash={{ .TokenHash }}&type=email&next={{ .RedirectTo }}
//   Confirm signup:  {{ .SiteURL }}/api/auth/confirm?token_hash={{ .TokenHash }}&type=signup&next={{ .RedirectTo }}
//   Reset password:  {{ .SiteURL }}/api/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next={{ .RedirectTo }}
//
// Each type has a sensible landing page when the link carries no `next`.
//
// Opening the link (GET) only leads to /login/confirm, which asks. The button
// there posts back here, and that is what signs in: a mail scanner opening the
// link can't use it up, and nobody changes account without choosing to.

const TYPES = new Set<EmailOtpType>(["signup", "invite", "magiclink", "recovery", "email_change", "email"]);

const DEFAULT_NEXT: Partial<Record<EmailOtpType, string>> = {
  signup: "/onboarding",
  invite: "/onboarding",
  recovery: "/login/reset",
};

/** The link's parts, from its query string or from the form that carries them on. */
function readLink(from: URLSearchParams | FormData) {
  const field = (name: string) => String(from.get(name) ?? "");
  const rawType = field("type") || "email";
  const type = TYPES.has(rawType as EmailOtpType) ? (rawType as EmailOtpType) : null;
  // {{ .RedirectTo }} is the whole callback address the login form asked for,
  // with the page to land on inside it.
  const asked = field("next");
  const page = URL.canParse(asked) ? new URL(asked).searchParams.get("next") : asked;
  return { token_hash: field("token_hash"), type, next: safeNext(page, (type && DEFAULT_NEXT[type]) || "/") };
}

/** Sent by the button on our own page, not by a form on someone else's. */
function fromOurPage(req: NextRequest): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = req.headers.get("origin") ?? "";
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  return URL.canParse(origin) && new URL(origin).host === host;
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  return ask(origin, readLink(searchParams));
}

export async function POST(request: NextRequest) {
  const { origin } = new URL(request.url);
  const link = readLink(await request.formData());
  if (!link.token_hash || !link.type || !fromOurPage(request)) return ask(origin, link);

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ token_hash: link.token_hash, type: link.type });
  return NextResponse.redirect(error ? loginError(origin, error.message, link.next) : `${origin}${link.next}`, 303);
}

function ask(origin: string, { token_hash, type, next }: ReturnType<typeof readLink>): NextResponse {
  if (!token_hash || !type) return NextResponse.redirect(loginError(origin, token_hash ? "invalid_type" : "missing_token", next), 303);
  return NextResponse.redirect(`${origin}/login/confirm?${new URLSearchParams({ token_hash, type, next })}`, 303);
}

function loginError(origin: string, reason: string, next: string): string {
  const u = new URL("/login", origin);
  u.searchParams.set("error", "auth");
  u.searchParams.set("reason", reason.slice(0, 200));
  if (next !== "/") u.searchParams.set("next", next);
  return u.toString();
}
