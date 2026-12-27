import type { Metadata } from "next";
import Link from "next/link";
import { BookOpenText, Trophy, Waypoints } from "lucide-react";
import { Suspense } from "react";
import { ClosingLine, MarketingShell } from "@/components/marketing/SiteChrome";
import { AgedBrief } from "@/components/marketing/AgedBrief";
import { Faq, type FaqEntry } from "@/components/marketing/Faq";
import { PlanCards } from "@/components/marketing/PlanTable";
import { ProductPreview } from "@/components/marketing/ProductPreview";
import { APP_STORE_URL, SIGN_UP } from "@/components/marketing/site";
import InstallGuide from "@/components/InstallGuide";
import { getAgedBrief } from "@/lib/agedBrief";
import { recordView, TOO_FEW } from "@/components/record/recordModel";
import { loadHouseRecord } from "@/lib/houseRecordServer";
import { formatMove } from "@/lib/marketTypes";
import { METER_LABEL, PLANS, TRIAL_DAYS } from "@/lib/plans";
import m from "@/components/marketing/Marketing.module.css";
import s from "./welcome.module.css";
import DeletedNotice from "./DeletedNotice";

// The public landing page. The same for every visitor, but rendered on request
// rather than at build time: two sections read the house account, and a build
// has no service key, so a prerendered page would ship without them. Both
// loaders are cached at the data layer (as on /record), and both stream in, so
// neither can hold up the headline.
export const dynamic = "force-dynamic";

const TITLE = "Bacon: wake up to the market, already read";
const DESCRIPTION =
  "One short page every day, before the US market opens: what mattered overnight and three to five ideas, each with what would prove it wrong. Bacon keeps score in public.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: "/welcome" },
  robots: { index: true, follow: true },
  openGraph: { type: "website", siteName: "Bacon", url: "/welcome", title: TITLE, description: DESCRIPTION },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
};

const FREE = PLANS.free;

const FAQ: FaqEntry[] = [
  {
    q: "Is this financial advice?",
    a: (
      <>
        <p>
          No. Bacon shows you where separate signals agree, what would prove an idea right and what would prove it wrong. The decision
          is yours. It doesn&apos;t know your finances, your goals or how much risk suits you, it isn&apos;t a broker or a
          licensed adviser, and like any analysis it can be wrong.
        </p>
        <p><Link href="/legal/disclaimer">Read the full disclaimer</Link></p>
      </>
    ),
  },
  {
    q: "Where do the numbers come from?",
    a: (
      <>
        <p>
          From data providers, never from the AI&apos;s memory. Prices and the day&apos;s movers come from market-data
          providers, rates and inflation from the Federal Reserve&apos;s FRED database, and company financials and insider
          buying from SEC filings.
        </p>
        <p>Figures are shown with their source. If the AI states a number it can&apos;t source, a data check flags it so you know to verify it.</p>
      </>
    ),
  },
  {
    q: "How does it grade itself?",
    a: (
      <p>
        Every call is dated and filed. A call to buy or sell is priced thirty days later against the same money in the
        S&amp;P 500, using the fund SPY, and the result is final when the idea&apos;s own time frame is up. Ideas that only
        say watch or hold are listed, not graded. Bacon&apos;s own record is public, misses included.{" "}
        <Link href="/record">See the record</Link>
      </p>
    ),
  },
  {
    q: "What’s in the free plan?",
    a: (
      <>
        <p>
          The shared daily brief, {FREE.limits.analysis} {METER_LABEL.analysis.many} and {FREE.limits.chat}{" "}
          {METER_LABEL.chat.many} a month, up to {FREE.watchlistMax} names to follow, and the public record.
        </p>
        <p>
          Every new account also starts with {TRIAL_DAYS} days of Pro, no card needed. When they end you move to Free unless
          you choose a plan. <Link href="/pricing">Compare plans</Link>
        </p>
      </>
    ),
  },
  {
    q: "Can I cancel any time?",
    a: (
      <p>
        Yes. Paid plans renew monthly or yearly until you cancel. {APP_STORE_URL
          ? "On the web, open Account, then Plan. If you subscribed in the iPhone app, cancel in your Apple ID’s subscription settings."
          : "Open Account, then Plan."}{" "}
        You keep your plan until the end of the period you&apos;ve paid for.
      </p>
    ),
  },
  {
    q: "What happens to my data?",
    a: (
      <p>
        The names you follow, your themes, settings and chats belong to your account and stay private to it. We don&apos;t
        sell personal data. You can delete your account and everything in it from inside the app, under Account.{" "}
        <Link href="/legal/privacy">Read the privacy policy</Link>
      </p>
    ),
  },
  {
    q: "Can I use it on my phone?",
    a: (
      <>
        <p>Yes. It&apos;s the same account on every device, and you can add Bacon to your home screen like an app.</p>
        {APP_STORE_URL && <p><a href={APP_STORE_URL} className="ui-btn ui-btn--primary" rel="noopener">Get the iPhone app</a></p>}
        <InstallGuide />
      </>
    ),
  },
];

export default function WelcomePage() {
  return (
    <MarketingShell current="home">
      <Suspense fallback={null}>
        <DeletedNotice />
      </Suspense>

      <section className={`${m.yolk} ${s.hero}`} aria-labelledby="hero-title">
        <div className={m.container}>
          <h1 id="hero-title" className={s.h1}>Wake up to the market, <span>already read.</span></h1>
          <div className={s.pitch}>
            <p className={s.sentence}>
              One short page every day, before the US market opens: what mattered overnight, and three to five ideas, each
              with what would prove it wrong.
            </p>
            <div className={s.act}>
              <Link href={SIGN_UP} className="ui-btn ui-btn--primary ui-btn--lg">Start free</Link>
              <Link href="/record" className={`${m.link} ${s.recordLink}`}>See how past ideas did</Link>
              <p className={s.terms}>{TRIAL_DAYS} days of Pro. No card.</p>
            </div>
          </div>
        </div>
      </section>

      <div className={`${m.container} ${s.product}`}>
        <Suspense fallback={<div className={s.wait} aria-hidden="true" />}>
          <Product />
        </Suspense>
      </div>

      <section className={m.section} aria-labelledby="how-title">
        <div className={m.container}>
          <h2 id="how-title" className={m.h2}>How it works</h2>
          <div className={s.how}>
            <div>
              <BookOpenText aria-hidden="true" />
              <h3>It does the reading</h3>
              <p>Big movers, company filings, insider buying, interest rates, commodities, headlines, and everything you follow.</p>
            </div>
            <div>
              <Waypoints aria-hidden="true" />
              <h3>It picks only what adds up</h3>
              <p>An idea makes the page when separate signals agree. Each one tells you what would prove it wrong.</p>
            </div>
            <div>
              <Trophy aria-hidden="true" />
              <h3>It keeps score in public</h3>
              <div>
                <p>Calls to buy or sell are checked against the S&amp;P 500 after 30 days. Ideas that say watch or hold are listed, not graded. The misses stay up. <Link href="/record" className={m.link}>See the record</Link></p>
                <Suspense fallback={null}>
                  <Score />
                </Suspense>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className={m.section} aria-labelledby="plans-title">
        <div className={m.container}>
          <div className={s.plansHead}>
            <h2 id="plans-title" className={m.h2}>What it costs</h2>
            <p>
              Every account starts with {TRIAL_DAYS} days of Pro, then moves to Free unless you choose a plan.{" "}
              <Link href="/pricing" className={m.link}>Compare everything</Link>
            </p>
          </div>
          <PlanCards />
        </div>
      </section>

      <Faq title="Questions" items={FAQ} />

      <ClosingLine title="Have tomorrow’s brief waiting for you">
        Free to start, with {TRIAL_DAYS} days of Pro and no card.
      </ClosingLine>
    </MarketingShell>
  );
}

/** The product is a real past brief. The made-up one stands in only when there is none of the right age. */
async function Product() {
  const brief = await getAgedBrief();
  return brief ? <AgedBrief brief={brief} /> : <ProductPreview />;
}

/**
 * The house record so far, through the same adapter /record reads, so the two
 * pages can't disagree. Settled calls only, and nothing until there are enough
 * to mean something, whichever way they went.
 */
async function Score() {
  const { calls } = await loadHouseRecord().catch(() => ({ calls: [] }));
  const { settled, right, open, average } = recordView(calls);
  if (settled.length < TOO_FEW) return null;
  return (
    <dl className={s.score}>
      <div><dt>Went the way it said</dt><dd>{right} of {settled.length}</dd></div>
      <div><dt>Still open</dt><dd>{open}</dd></div>
      {average && (
        <>
          <div><dt>Average move, calls to buy</dt><dd>{formatMove(average.calls)}</dd></div>
          <div><dt>S&amp;P 500, same days</dt><dd>{formatMove(average.market)}</dd></div>
        </>
      )}
    </dl>
  );
}
