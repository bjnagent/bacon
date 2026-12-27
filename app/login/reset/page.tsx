import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safeNext";
import AuthFrame from "../AuthFrame";
import { openedLinkRecently } from "../recentLink";
import ResetForm from "./ResetForm";
import s from "../login.module.css";

export const metadata: Metadata = {
  title: "Choose a new password · Bacon",
  robots: { index: false, follow: false },
};

// Where a password-reset email lands (via /api/auth/callback or /confirm,
// which have already turned the link into a session). Without that session the
// link was stale, so send them back to request a fresh one.
export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams;
  const sb = await createClient();
  const { data } = await sb.auth.getClaims();
  const claims = data?.claims as { sub?: string; email?: string; amr?: unknown } | undefined;
  if (!claims?.sub) redirect("/login?error=reset");
  // Signed in already, but not by a link just now: this one was stale too.
  if (!openedLinkRecently(claims)) {
    return (
      <AuthFrame>
        <div className={s.head}>
          <h1>That link has expired</h1>
          <p>You&apos;re still signed in. You can change your password in Account, or get a new link there.</p>
        </div>
        <Link href="/account/password" className={s.textLink}>Change password in Account</Link>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <div className={s.head}>
        <h1>Choose a new password</h1>
        <p>You&apos;ll stay signed in on this device.</p>
      </div>
      <ResetForm email={claims.email ?? ""} next={safeNext(sp.next)} />
    </AuthFrame>
  );
}
