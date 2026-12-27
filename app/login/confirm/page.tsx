import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Callout } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import AuthFrame from "../AuthFrame";
import ConfirmForm from "./ConfirmForm";
import s from "../login.module.css";

export const metadata: Metadata = {
  title: "Finish signing in · Bacon",
  robots: { index: false, follow: false },
};

// Where an emailed link lands first (via /api/auth/confirm). Which account the
// link belongs to can't be known without using it up, so this asks in general
// terms, and says who is signed in now when somebody is.

interface Copy { title: string; body: string; cta: string }

const SIGN_IN: Copy = {
  title: "Sign in to Bacon?",
  body: "Only go on if you asked for this link.",
  cta: "Sign in",
};
const SIGN_UP: Copy = {
  title: "Confirm your email",
  body: "One more step and your account is ready. Only go on if you signed up for Bacon.",
  cta: "Confirm and continue",
};
const COPY: Record<string, Copy> = {
  signup: SIGN_UP,
  invite: SIGN_UP,
  email_change: {
    title: "Change your email?",
    body: "This finishes changing the email on your Bacon account. Only go on if you asked for it.",
    cta: "Change my email",
  },
  recovery: {
    title: "Reset your password?",
    body: "Next, you choose a new password. Only go on if you asked for this link.",
    cta: "Continue",
  },
};

export default async function ConfirmPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const field = (name: string) => (typeof sp[name] === "string" ? sp[name] : "");
  const link = { token_hash: field("token_hash"), type: field("type"), next: field("next") };
  if (!link.token_hash) redirect("/login");

  const sb = await createClient();
  const { data } = await sb.auth.getClaims();
  const claims = data?.claims as { sub?: string; email?: string } | undefined;
  const copy = COPY[link.type] ?? SIGN_IN;

  return (
    <AuthFrame>
      <div className={s.head}>
        <h1>{copy.title}</h1>
        <p>{copy.body}</p>
      </div>
      {claims?.sub && (
        <Callout tone="warn">
          You&apos;re already signed in{claims.email && <> as <strong>{claims.email}</strong></>}. If this link is for a different account, going on will switch you to that one.
        </Callout>
      )}
      <ConfirmForm link={link} cta={copy.cta} />
      {claims?.sub && <Link href="/" className={s.textLink}>Stay in this account</Link>}
    </AuthFrame>
  );
}
