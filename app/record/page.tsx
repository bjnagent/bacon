import type { Metadata } from "next";
import { ClosingLine, MarketingShell } from "@/components/marketing/SiteChrome";
import m from "@/components/marketing/Marketing.module.css";
import { loadHouseRecord } from "@/lib/houseRecordServer";
import { HouseRecordBody } from "@/components/record/HouseRecordBody";
import { answerTitle } from "@/components/record/RecordAnswer";
import { recordView, TOO_FEW } from "@/components/record/recordModel";

// The public record. No login, because proof behind a login isn't proof.
//
// Every priced call Bacon's house account has made is listed here, the ones
// that worked and the ones that didn't, in the order they were filed, with no
// way to reorder or filter by outcome. That is the whole point: any newsletter
// can show you its winners. The guarantees (README, "The house record"):
//
//   - No outcome filter. The loader hands over every priced call and the page
//     renders all of them; the score comes from the same list.
//   - Open calls say they're open (priced, end date not yet reached).
//   - The S&P 500 comparison uses only calls that have one, on both sides.
//   - Live calls never appear: nothing shows until its 30-day pricing, so the
//     page can't front-run members. They are counted, not listed.
//
// Unset HOUSE_USER_ID and the page says the record isn't live. It never falls
// back to another account.

export const dynamic = "force-dynamic";

const TITLE = "Bacon's track record: every call, right or wrong";
const DESCRIPTION = "Every call Bacon files on its own account is priced against real closes and the S&P 500, then published here, right or wrong.";

export async function generateMetadata(): Promise<Metadata> {
  // A shared link should carry the live score, not a promise. Same cached
  // loader as the page, so this costs nothing extra.
  const record = await loadHouseRecord().catch(() => null);
  const view = record?.calls.length ? recordView(record.calls) : null;
  const description = view && view.right + view.wrong >= TOO_FEW ? `${answerTitle(view)}. ${DESCRIPTION}` : DESCRIPTION;
  return {
    title: { absolute: TITLE },
    description,
    alternates: { canonical: "/record" },
    robots: { index: true, follow: true },
    openGraph: { type: "website", siteName: "Bacon", url: "/record", title: TITLE, description },
    twitter: { card: "summary_large_image", title: TITLE, description },
  };
}

const todayIso = () => new Date().toISOString().slice(0, 10);

export default async function RecordPage() {
  const { configured, summary, calls, truncated } = await loadHouseRecord();
  return (
    <MarketingShell current="record">
      <div className={m.container}>
        <HouseRecordBody configured={configured} summary={summary} calls={calls} truncated={truncated} today={todayIso()} />
      </div>
      <ClosingLine title="Keep a record of your own">
        Bacon files a call for every idea in your brief and grades them exactly like this.
      </ClosingLine>
    </MarketingShell>
  );
}
