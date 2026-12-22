import type { ReactNode } from "react";
import type { HouseSummary, PublicCall } from "@/lib/houseRecord";
import { isVoidCall } from "@/lib/recordStats";
import { CallTable } from "./CallTable";
import { GradingMethod } from "./GradingMethod";
import { RecordAnswer } from "./RecordAnswer";
import { RecordPicture } from "./RecordPicture";
import { count, fmtDate, pricedFrom, recordView } from "./recordModel";
import s from "./Record.module.css";

// The house record itself, as the public /record page shows it: the same
// answer, pictures and table a member sees on their own record. Split from the
// page (which only loads the data) so it renders in tests with fixtures; the
// guarantees below are tested in HouseRecordBody.test.tsx, not taken on trust.
//
//   - Every priced call is listed; nothing is dropped for its outcome, and
//     there is no control to sort or filter by it.
//   - Open (unsettled) calls say they're open.
//   - Live (unpriced) calls never render, even if a caller passes them: that
//     would let the public page front-run members. They are counted instead.
//   - Targets never render. What a member paid for stays with members.

export interface HouseRecordBodyProps {
  configured: boolean;
  summary: HouseSummary | null;
  calls: PublicCall[];
  truncated: boolean;
  /** YYYY-MM-DD, from the server, so status text doesn't depend on the viewer's clock. */
  today: string;
}

const EYEBROW = "Bacon's own track record";
const keyOf = (c: PublicCall, i: number) => `${c.instrument}-${c.calledAt}-${i}`;

export function HouseRecordBody({ configured, summary, calls, truncated, today }: HouseRecordBodyProps) {
  if (!configured) {
    return (
      <State title="The house record isn't live yet">
        It starts with the first brief Bacon files on its own account, and the first results land 30 days later. Nothing
        will be back-filled and nothing removed.
      </State>
    );
  }
  if (!summary) {
    return (
      <State title="The record couldn't be loaded just now">
        That&apos;s a problem on our side, not a gap in the record. Try again in a few minutes.
      </State>
    );
  }
  // Belt and braces: the loader already withholds live calls. One that names
  // nothing to price never gets a price, so it shows once it is as old as the rest.
  const shown = calls.filter((c) => c.actualPct != null || (isVoidCall(c) && pricedFrom(c) <= today));
  if (summary.priced === 0 || !shown.length) {
    return (
      <State title="Nothing graded yet">
        {summary.filed > 0
          ? `${count(summary.filed, "call")} filed and waiting. A call is first priced 30 days after it's made, so the first results land a month after the first brief.`
          : "No calls filed yet. The record starts with Bacon's first brief on its own account."}
      </State>
    );
  }

  const view = recordView(shown);
  const waiting = summary.filed - summary.priced;

  return (
    <div className={s.public}>
      <div className={s.publicHead}>
        <RecordAnswer view={view} today={today} eyebrow={EYEBROW} id="record-title" />
        <div className={s.about}>
          <p>Bacon files these calls on its own account, in the same morning brief members get. Each one is priced against real closes, and the result is published here whether it&apos;s good or bad.</p>
          <p><a href="#method" className="section-action">How grading works</a></p>
        </div>
      </div>

      <RecordPicture calls={view.benched.map((call, i) => ({ key: keyOf(call, i), call }))} undrawn={view.settled.length - view.benched.length} />

      <section className="section" aria-labelledby="calls-title">
        <div>
          <h2 id="calls-title" className="section-title">Every call old enough to price</h2>
          <p className="section-sub">
            Newest first, with no way to sort or filter by result.{summary.firstCallAt ? ` The record starts ${fmtDate(summary.firstCallAt)}.` : ""}
          </p>
        </div>
        <CallTable rows={view.all} keyOf={keyOf} today={today} label="Every call old enough to price, newest first" />
        {(truncated || waiting > 0) && (
          <p className={s.fine}>
            {truncated ? "These are the most recent 500 calls. " : ""}
            {waiting > 0 ? `${count(waiting, "newer call is", "newer calls are")} filed but not graded yet. ${waiting === 1 ? "It appears" : "They appear"} here once priced at 30 days.` : ""}
          </p>
        )}
      </section>

      <Method />
    </div>
  );
}

function Method() {
  return (
    <section className="section" id="method" aria-labelledby="method-title" style={{ scrollMarginTop: 80 }}>
      <h2 id="method-title" className="section-title">How grading works</h2>
      <GradingMethod audience="public" />
    </section>
  );
}

function State({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={s.public}>
      <div className={s.state}>
        <header>
          <p className={s.eyebrow}>{EYEBROW}</p>
          <h1 id="record-title" className={s.headline}>{title}</h1>
        </header>
        <p>{children}</p>
      </div>
      <Method />
    </div>
  );
}
