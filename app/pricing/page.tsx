import type { Metadata } from "next";
import Link from "next/link";
import { ClosingLine, MarketingShell } from "@/components/marketing/SiteChrome";
import { Faq, type FaqEntry } from "@/components/marketing/Faq";
import { IntervalSwitch } from "@/components/marketing/IntervalSwitch";
import { METERS, METER_HELP, PlanTable } from "@/components/marketing/PlanTable";
import { APP_STORE_URL, CONTACT_EMAIL, REFUND_WINDOW_DAYS } from "@/components/marketing/site";
import { METER_LABEL, PLANS, PLAN_ORDER, TRIAL_DAYS, annualSavingPct, formatPrice, limitsFor } from "@/lib/plans";
import m from "@/components/marketing/Marketing.module.css";
import s from "@/components/marketing/Pricing.module.css";

// Public pricing. Every price, allowance and feature row is read from
// lib/plans, the same catalog the paywall shows and the server enforces, so
// this page cannot drift from what people are actually charged or allowed.
// Static: prerendered once, so the lines about email and the iPhone app follow the
// environment it was built with; the monthly/yearly switch is a tiny client island.

const priceLine = PLAN_ORDER.filter((p) => PLANS[p].price.monthly > 0)
  .map((p) => `${PLANS[p].name} ${formatPrice(PLANS[p].price.monthly)} a month`).join(", ");

export const metadata: Metadata = {
  title: "Pricing · Bacon",
  description: `Start free. ${priceLine}, or less if you pay yearly. Every new account gets ${TRIAL_DAYS} days of Pro, no card needed.`,
  alternates: { canonical: "/pricing" },
  robots: { index: true, follow: true },
  openGraph: { type: "website", siteName: "Bacon", url: "/pricing", title: "Bacon pricing", description: `Free, then ${priceLine}. ${TRIAL_DAYS} days of Pro on every new account.` },
};

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const listAnd = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

const TRIAL = limitsFor("pro", true);
const trialAllowance = listAnd(METERS.filter((k) => TRIAL[k] > 0).map((k) => `${TRIAL[k]} ${TRIAL[k] === 1 ? METER_LABEL[k].one : METER_LABEL[k].many}`));

const FAQ: FaqEntry[] = [
  {
    q: `How does the ${TRIAL_DAYS}-day trial work?`,
    a: (
      <>
        <p>
          Every new account starts on Pro for {TRIAL_DAYS} days. There&apos;s no card and nothing to cancel. You get
          Pro&apos;s features with a trial-sized allowance: {trialAllowance}.
        </p>
        <p>When the trial ends you move to Free automatically, unless you choose a plan. You&apos;re never charged without choosing to subscribe.</p>
      </>
    ),
  },
  {
    q: "What counts as a full report, a pressure test or a refresh?",
    a: (
      <ul className={s.defs}>
        {METERS.map((k) => (
          <li key={k}><strong>{cap(METER_LABEL[k].one)}:</strong> {METER_HELP[k]}</li>
        ))}
        <li>Your daily brief, the house brief and the public record never count against an allowance.</li>
      </ul>
    ),
  },
  {
    q: "When do allowances reset?",
    a: (
      <p>
        On the first day of each calendar month (UTC). Unused allowance doesn&apos;t roll over. If you reach a limit, that
        one action pauses until the reset and everything else keeps working. You can also upgrade for a bigger
        allowance straight away.
      </p>
    ),
  },
  {
    q: "How does billing work?",
    a: (
      <p>
        Paid plans are billed monthly or yearly, in advance, in US dollars plus any applicable tax. They renew
        automatically at the end of each period until you cancel.
      </p>
    ),
  },
  // Only once there is an app to subscribe in.
  ...(APP_STORE_URL ? [{
    q: "What’s the difference between the App Store and the web?",
    a: (
      <p>
        It&apos;s the same plan on the same account, wherever you sign in. Subscribe in the iPhone app and Apple handles
        billing; you manage it in your Apple ID&apos;s subscription settings. Subscribe on the web and our payment
        processor, Stripe, handles it; you manage it in Account, under Plan. App Store prices are set in your local
        currency by Apple, so they can differ slightly from the US-dollar web price.
      </p>
    ),
  }] : []),
  {
    q: "How do I cancel?",
    a: (
      <p>
        Any time, in a couple of taps. {APP_STORE_URL
          ? "On the web, open Account, then Plan. If you subscribed through the App Store, open Settings on your iPhone, tap your name, then Subscriptions."
          : "Open Account, then Plan."}{" "}
        You keep your plan until the end of the period you&apos;ve paid for, then move to Free.
      </p>
    ),
  },
  {
    q: "Do you offer refunds?",
    a: (
      <>
        <p>
          {APP_STORE_URL && <strong>Bought on the web: </strong>}If it isn&apos;t for you, email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>{" "}
          within {REFUND_WINDOW_DAYS} days of your first payment for a plan and we&apos;ll refund it in full. After that,
          payments aren&apos;t refundable except where the law requires, but cancelling stops the next renewal.
        </p>
        {APP_STORE_URL && (
          <p>
            <strong>Bought in the iPhone app: </strong>Apple handles refunds for these. Request one at
            reportaproblem.apple.com.
          </p>
        )}
      </>
    ),
  },
  {
    q: "Is there a fair-use policy?",
    a: (
      <p>
        Allowances are sized for one person doing their own research. Accounts are personal: no sharing logins, automated
        scraping, or reselling Bacon&apos;s output. <Link href="/legal/terms">Read the terms</Link>.
      </p>
    ),
  },
];

export default function PricingPage() {
  const saving = Math.max(...PLAN_ORDER.map(annualSavingPct));
  return (
    <MarketingShell current="pricing">
      <section className={`${m.container} ${s.hero}`}>
        <h1 className={s.h1}>Pricing</h1>
        <p className={s.lede}>
          <strong>Every account starts with {TRIAL_DAYS} days of Pro, no card needed.</strong> After that you&apos;re on
          Free unless you choose a plan.
        </p>
      </section>

      <section className={m.container} aria-label="Plans">
        <IntervalSwitch savingPct={saving} note={<p>US dollars, plus tax where it applies. Upgrade, downgrade or cancel any time.</p>}>
          <PlanTable />
        </IntervalSwitch>
      </section>

      <Faq title="Billing questions" items={FAQ} />

      <ClosingLine title={`Try Pro free for ${TRIAL_DAYS} days`}>
        No card. If it doesn&apos;t earn a place in your day, you stay on Free.
      </ClosingLine>
    </MarketingShell>
  );
}
