"use client";

import { useState } from "react";
import { Button, Move, Section } from "@/components/ui";
import type { PriceSeries } from "@/lib/marketTypes";
import { outcome, shortDate, verbOf, type PastCall } from "./name";
import s from "./Name.module.css";

const SHOWN = 5;

/** Every call Bacon has made on this name and how each has gone, next to the market. */
export default function PastCalls({ calls, series, spy, today, onRecord }: {
  /** Newest first. */
  calls: PastCall[];
  series: PriceSeries | null;
  spy: PriceSeries | null;
  today: string;
  onRecord: () => void;
}) {
  const [all, setAll] = useState(false);
  const rows = all ? calls : calls.slice(0, SHOWN);
  return (
    <Section
      title="Calls on this name"
      sub="Moves are from the close on the day of each call"
      action={<button type="button" className="section-action" onClick={onRecord}>Full record</button>}
    >
      <table className={s.calls}>
        <thead>
          <tr><th scope="col">Call</th><th scope="col">Since</th><th scope="col">S&amp;P 500</th><th scope="col">Result</th></tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const o = outcome(p, series, spy, today);
            const settled = o.result === "Right" || o.result === "Wrong";
            return (
              <tr key={p.call.id}>
                <td>
                  <span className={s.verb}>{verbOf(p.call.action)}</span> <span className={s.when}>{shortDate(p.call.calledAt)}</span>
                  {p.repeats > 0 && <span className={s.again}>Repeated {p.repeats === 1 ? "once" : `${p.repeats} times`}</span>}
                </td>
                <td>{o.move == null ? <span className={s.dash}>None yet</span> : <Move value={o.move} />}</td>
                <td>{o.bench == null ? <span className={s.dash} aria-label="No comparison">–</span> : <Move value={o.bench} />}</td>
                <td><span className={s.res} data-quiet={!settled || undefined}>{o.result}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {calls.length > SHOWN && !all && <Button size="sm" variant="tonal" className={s.more} onClick={() => setAll(true)}>Show all {calls.length}</Button>}
    </Section>
  );
}
