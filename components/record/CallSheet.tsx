"use client";

import type { ReactNode } from "react";
import { Sheet, Button, Move, Skeleton } from "@/components/ui";
import { PriceChart, type ChartRange } from "@/components/charts/PriceChart";
import { useSeries } from "@/lib/client/market";
import {
  CROWDING_LABEL, SOURCE_LABEL, actionLabel, fmtDate, fmtDay, gapOf, nameOf, pricedFrom, pricedOn, resultText, type RecordCall, type ScoredCall,
} from "./recordModel";
import s from "./CallSheet.module.css";

// One call in full: what was said and when, the price since with that day
// marked on it, and exactly how it was graded.

export function CallSheet({ scored, today, onClose, onOpenName }: {
  scored: ScoredCall<RecordCall> | null;
  today: string;
  onClose: () => void;
  onOpenName?: (symbol: string, cls?: string) => void;
}) {
  const c = scored?.call ?? null;
  const n = c ? nameOf(c) : null;
  const canOpen = !!c && !!onOpenName && c.source !== "property" && scored?.ungraded?.reason !== "void";
  return (
    <Sheet
      open={!!c}
      onClose={onClose}
      title={n ? n.name : ""}
      initialFocus="sheet"
      footer={canOpen && c ? (
        <Button block variant="primary" onClick={() => { onClose(); onOpenName?.(c.instrument, n?.cls); }}>Open {n?.name}</Button>
      ) : undefined}
    >
      {scored && <CallBody key={scored.call.id} scored={scored} today={today} />}
    </Sheet>
  );
}

function CallBody({ scored, today }: { scored: ScoredCall<RecordCall>; today: string }) {
  const c = scored.call;
  const symbol = pricedOn(c);
  const { get, loading } = useSeries([symbol]);
  const series = get(symbol);
  const gap = gapOf(c);
  const word = resultText(scored, today);
  const first = pricedFrom(c);
  const ended = c.settled && c.horizonDate <= today;

  return (
    <div className={s.body}>
      <div>
        <p className={s.said}><strong>{actionLabel(c.action)}</strong>, on {fmtDate(c.calledAt)}</p>
        <p className={s.verdict}>{word}</p>
        {c.actualPct != null ? (
          <p className={s.line}>
            It {ended ? "moved" : "has moved"} <Move value={c.actualPct} />{ended ? ` by ${fmtDay(c.horizonDate)}` : " so far"}.
            {c.benchPct != null && gap != null ? <> The S&amp;P&nbsp;500 {ended ? "moved" : "has moved"} <Move value={c.benchPct} /> over the same days{level(gap, ended)}.</> : " There's no fair S&P 500 comparison for this one."}
          </p>
        ) : scored.outcome === "open" ? (
          <p className={s.line}>{first > today ? `First priced ${fmtDate(first)}, 30 days after the call.` : "Old enough to price. The next nightly run should reach it."} It stays on the record whatever happens.</p>
        ) : null}
        {scored.ungraded && <p className={s.line}>{scored.ungraded.reason === "repeat" ? `Bacon had already made this call on ${fmtDay(scored.ungraded.of)}. Saying it again isn't a new call, so only that one counts.` : WHY[scored.ungraded.reason]}</p>}
      </div>

      {series ? (
        <PriceChart
          series={series} height={190} ranges={false} cone={false} caption={false}
          range={rangeFor(series.points, c.calledAt)}
          marks={[{ date: c.calledAt, label: `Called ${fmtDay(c.calledAt)}` }, ...(ended ? [{ date: c.horizonDate, label: `Settled ${fmtDay(c.horizonDate)}` }] : [])]}
        />
      ) : symbol && loading ? <Skeleton height={190} /> : null}

      <dl className={s.facts}>
        <Fact k="Where from">{SOURCE_LABEL[c.source] ?? c.source}</Fact>
        <Fact k="How sure">{c.conviction != null ? `${c.conviction} out of 5` : "Not stated"}</Fact>
        <Fact k="Target">{c.targetText?.trim() || "None stated"}</Fact>
        {c.targetErrPct != null && <Fact k="Against target">Ended {Math.abs(c.targetErrPct).toFixed(1)}% {c.targetErrPct < 0 ? "below" : "above"} it</Fact>}
        {c.crowded && <Fact k="At the time">{CROWDING_LABEL[c.crowded] ?? c.crowded}</Fact>}
        <Fact k={ended ? "Settled" : "Settles"}>{fmtDate(c.horizonDate)}</Fact>
      </dl>
      <p className={s.note}>Moves run from the last close on or before the day of the call. Price only, no dividends or fees.</p>
    </div>
  );
}

const WHY = {
  void: "It names no single thing with a price, so it can't be graded. It's listed so nothing is hidden.",
  "no-direction": "Watch and hold don't say which way the price should go, so this isn't scored.",
} as const;

const level = (gap: number, ended: boolean) => (Math.abs(gap) < 0.05 ? ", so they're level" : `, so it ${ended ? "finished" : "is"} ${Math.abs(gap).toFixed(1)} points ${gap > 0 ? "ahead" : "behind"}`);

/** The shortest chart that still shows the day of the call. */
function rangeFor(points: { d: string }[], day: string): ChartRange {
  const since = points.filter((p) => p.d >= day).length;
  return since <= 18 ? "1M" : since <= 60 ? "3M" : "6M";
}

function Fact({ k, children }: { k: string; children: ReactNode }) {
  return <><dt>{k}</dt><dd>{children}</dd></>;
}
