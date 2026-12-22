"use client";

import { useMemo } from "react";
import { CallSwarm, type SwarmCall } from "./CallSwarm";
import { ValueChart } from "./ValueChart";
import { expectedDirection } from "@/lib/callDirection";
import { buildValueSeries, count, STAKE, usd0, type GradableCall } from "./recordModel";
import s from "./Record.module.css";

// The two pictures, shared by the Record tab and the public page: every settled
// call as a dot, and what $10,000 in each would have become.

/** Fewer dots than this is not a picture of anything. The table has them all. */
const MIN_DOTS = 5;

export function RecordPicture<T extends GradableCall>({ calls, undrawn = 0, onOpen }: {
  /** Settled calls that have an S&P 500 comparison (`view.benched`), keyed. */
  calls: SwarmCall<T>[];
  /** Settled calls without one, which can't be placed. */
  undrawn?: number;
  onOpen?: (key: string) => void;
}) {
  const series = useMemo(() => buildValueSeries(calls.map((c) => c.call)), [calls]);
  const last = series[series.length - 1];
  const falls = calls.some((c) => expectedDirection(c.call.action) === -1);
  if (calls.length < MIN_DOTS) return null;

  return (
    <>
      <section className="section" aria-labelledby="swarm-title">
        <div>
          <h2 id="swarm-title" className="section-title">Against the S&amp;P&nbsp;500</h2>
          <p className={s.caption}>
            Each dot is a call. Filled ones went the right way; hollow ones didn&apos;t.
            {falls ? " A call to avoid or sell is right when the price falls, so a good one sits on the left." : ""}
            {undrawn > 0 ? ` ${count(undrawn, "property call")} ${undrawn === 1 ? "isn't" : "aren't"} drawn: there's no fair S&P\u00a0500 comparison.` : ""}
          </p>
        </div>
        <div className={s.card}><CallSwarm calls={calls} onOpen={onOpen} /></div>
      </section>

      {series.length >= 2 && last && (
        <section className={s.money} aria-labelledby="money-title">
          <div className={s.moneyText}>
            <h2 id="money-title" className="section-title">{usd0(STAKE)} in every call</h2>
            <p>
              {count(last.calls, "call")}, {usd0(last.invested)} in all. It ended worth <strong className="t-num">{usd0(last.value)}</strong>. The
              same money in the S&amp;P&nbsp;500 over the same days ended worth <strong className="t-num">{usd0(last.spyValue)}</strong>.
            </p>
            <p className={s.fine}>
              A yardstick, not money anyone made: price moves only, no dividends or fees.
              {falls ? " It buys everything named, even calls to avoid, so a good one of those pulls the line down." : ""}
            </p>
          </div>
          <ValueChart points={series} />
        </section>
      )}
    </>
  );
}
