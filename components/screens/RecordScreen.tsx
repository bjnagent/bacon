"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useApp } from "@/components/app/AppContext";
import { Section, Button, Callout } from "@/components/ui";
import { RecordAnswer, RecordAnswerSkeleton } from "@/components/record/RecordAnswer";
import { RecordPicture } from "@/components/record/RecordPicture";
import { CallList } from "@/components/record/CallList";
import { CallSheet } from "@/components/record/CallSheet";
import { CallTableSkeleton } from "@/components/record/CallTable";
import { Lessons } from "@/components/record/Lessons";
import { GradingMethod } from "@/components/record/GradingMethod";
import { BriefHistory, BriefHistorySkeleton, BriefSheet, KillAlerts, briefsLine } from "@/components/record/BriefHistory";
import { useRecordData } from "@/components/record/useRecordData";
import { useBriefHistory } from "@/components/record/useBriefHistory";
import { addDays, briefResults, lessons, recordView } from "@/components/record/recordModel";
import type { BriefRow } from "@/components/record/briefModel";
import type { ApiError } from "@/lib/client/api";
import s from "@/components/record/Record.module.css";

// The track record: every call this account's desk has filed, scored against
// real prices and the S&P 500. It answers first ("31 of 79 calls went the right
// way"), then shows it, then lists it. This is the product's proof, so it reads
// the same at 39% as at 60%, and it shares every part with the public record.

const NO_BRIEFS: BriefRow[] = [];
/** The page's name. The answer under it is the heading that matters, so that is the h1. */
const Title = () => <p className="page-title">Record</p>;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export default function RecordScreen({ active }: { active: boolean }) {
  const app = useApp();
  const data = useRecordData(active);
  const [openId, setOpenId] = useState<string | null>(null);

  const briefs = data.briefs ?? NO_BRIEFS;
  const briefApi = useBriefHistory(briefs, data.updateBrief, () => { void app.refreshMe(); });

  const calls = useMemo(() => data.record?.calls ?? [], [data.record]);
  const view = useMemo(() => recordView(calls), [calls]);
  const dots = useMemo(() => view.benched.map((call) => ({ key: call.id, call })), [view]);
  const byDay = useMemo(() => briefResults(view.all), [view]);
  const min = data.record?.minGraded ?? 8;
  const learned = useMemo(() => lessons(view.settled, min), [view, min]);
  // "Today" is pinned to the last load, so dates on screen agree with the data.
  const today = data.loadedAt ? isoDay(data.loadedAt) : "";
  const open = openId ? view.all.find((x) => x.call.id === openId) ?? null : null;

  const how = (link: boolean) => (
    <Section title="How grading works" action={link ? <Link className="section-action" href="/record">Bacon&apos;s own record</Link> : undefined}>
      <GradingMethod />
    </Section>
  );

  // ---- loading / error / empty -------------------------------------------
  if (data.loading) {
    return (
      <div className="page" aria-busy="true">
        <Title />
        <RecordAnswerSkeleton />
        <div className={`ui-skel ${s.skelPlot}`} aria-hidden="true" />
        <Section title="Calls"><CallTableSkeleton /></Section>
        <Section title="Past briefs"><BriefHistorySkeleton /></Section>
      </div>
    );
  }

  if (!data.record && data.recordError) {
    const offline = data.recordError.code === "offline";
    return (
      <div className="page">
        <Title />
        <div className={s.state}>
          <header>
            <h1 className={s.headline}>{offline ? "You're offline" : "Your record didn't load"}</h1>
          </header>
          <p role="alert">{errDetail(data.recordError)}</p>
          <Button variant="primary" loading={data.busy} onClick={() => void data.reload()}>Try again</Button>
        </div>
      </div>
    );
  }

  const record = data.record;
  if (!record || (calls.length === 0 && briefs.length === 0 && !data.briefsError)) {
    return (
      <div className="page">
        <Title />
        <div className={s.state}>
          <header>
            <h1 className={s.headline}>Your record starts with your first brief</h1>
          </header>
          <p>
            Every idea in it is saved as a dated call. Thirty days later each one is priced against real closes and the
            S&amp;P&nbsp;500, and the results show up here, right or wrong.
          </p>
          <Link className="ui-btn ui-btn--primary" href="/record">See Bacon&apos;s own record</Link>
        </div>
        {data.migrationNeeded && <MigrationNote />}
        {how(false)}
        <Foot />
      </div>
    );
  }

  // ---- the record ----------------------------------------------------------
  return (
    <div className="page">
      <Title />
      <RecordAnswer view={view} today={today} />

      <KillAlerts briefs={briefs} onOpen={briefApi.open} since={today ? addDays(today, -7) : undefined} />

      <RecordPicture calls={dots} undrawn={view.settled.length - view.benched.length} onOpen={setOpenId} />

      <Section title="Calls" sub={record.truncated ? `Your ${calls.length} most recent` : undefined}>
        {calls.length
          ? <CallList calls={view.all} today={today} onOpen={setOpenId} />
          : <p className={s.emptyList}>No calls yet. They&apos;re saved from your daily brief and every full report.</p>}
      </Section>

      <div className={s.pair}>
        <Section title="Past briefs" sub={briefs.length ? briefsLine(briefApi.score) : undefined}>
          {data.migrationNeeded && <MigrationNote />}
          {data.briefsError && !data.briefs ? (
            <div className={s.emptyList}>
              <p role="alert">Your briefs didn&apos;t load. {errDetail(data.briefsError)}</p>
              <Button size="sm" style={{ marginTop: 10 }} loading={data.busy} onClick={() => void data.reload()}>Try again</Button>
            </div>
          ) : briefs.length ? (
            <BriefHistory briefs={briefs} api={briefApi} results={byDay} />
          ) : !data.migrationNeeded ? (
            <p className={s.emptyList}>No briefs yet. Each morning&apos;s brief is kept here, with what its ideas did next.</p>
          ) : null}
        </Section>
        <div className={s.column}>
          <Lessons items={learned} settled={view.settled.length} min={min} />
          {how(true)}
        </div>
      </div>

      <Foot />

      <CallSheet scored={open} today={today} onClose={() => setOpenId(null)} onOpenName={app.openName} />
      <BriefSheet briefs={briefs} api={briefApi} />
    </div>
  );
}

const Foot = () => <p className={s.foot}>Research, not investment advice. Past calls don&apos;t predict future ones.</p>;

// The server's own sentence when it tells the reader something (offline,
// signed out); otherwise just the next step, not a restatement of the title.
function errDetail(e: ApiError): string {
  if (e.code === "offline") return "Check your connection, then try again.";
  return e.code === "unauthenticated" ? e.message : "That's a problem on our side. Please try again.";
}

function MigrationNote() {
  return (
    <Callout tone="warn">
      Past briefs need one database update: run the latest <strong>supabase/schema.sql</strong> in the Supabase SQL editor. It&apos;s safe to run again. Briefs are kept from the next morning on.
    </Callout>
  );
}
