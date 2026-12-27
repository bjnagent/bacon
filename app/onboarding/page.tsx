import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { emailEnabled } from "@/lib/email";
import { getPlanState } from "@/lib/entitlements";
import { planHas } from "@/lib/plans";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safeNext";
import Onboarding from "./Onboarding";

export const metadata: Metadata = {
  title: "Set up · Bacon",
  robots: { index: false, follow: false },
};

// First-run setup, straight after sign-up. Lives outside app/(app) on purpose:
// it is full-screen with no tab bar or sidebar, so nothing to wander off to
// before the three steps are done (or skipped).
//
// proxy.ts already bounces signed-out visitors, but a page must not rely on
// that alone: check the session here too.
export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sb = await createClient();
  const { data } = await sb.auth.getClaims();
  if (!data?.claims?.sub) redirect("/login?next=/onboarding");

  const sp = await searchParams;
  // Only what this account can have today: a switch for an email nobody sends, or
  // one the plan would refuse, is a promise broken on day one.
  const { plan } = await getPlanState(sb, { id: data.claims.sub, email: data.claims.email });
  const offers = { watch: planHas(plan, "kill_watch"), email: emailEnabled() && planHas(plan, "email_brief"), personal: planHas(plan, "personal_brief") };
  return <Onboarding next={safeNext(sp.next)} offers={offers} />;
}
