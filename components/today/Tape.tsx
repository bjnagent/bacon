"use client";

import { Move } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { formatPrice, type MarketResponse, type TapeItem } from "@/lib/marketTypes";
import s from "./Tape.module.css";

const shortDate = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

/** Calendar days between a reading and the last session; a weekend is not "stale". */
function daysBehind(item: TapeItem, lastSession: string): number {
  return (Date.parse(lastSession) - Date.parse(item.asOf.slice(0, 10))) / 86_400_000;
}

/**
 * The market at a glance. It opens by saying WHEN these prices are from — every
 * figure after it is that session's, and anything older carries its own date
 * instead of borrowing the label.
 */
export default function Tape({ data, loading, onOpen }: { data: MarketResponse | null; loading: boolean; onOpen: (symbol: string) => void }) {
  if (loading && !data) {
    return (
      <div className={s.tape} aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className={s.item}><span className={`ui-skel ${s.skelA}`} /><span className={`ui-skel ${s.skelB}`} /></div>
        ))}
      </div>
    );
  }
  if (!data?.tape.length) return null;
  const { clock, tape } = data;
  return (
    <div className={s.tape} role="group" aria-label={`Markets, ${clock.closeLabel}`}>
      <div className={s.when}>
        <span>Markets</span>
        <strong>{clock.isOpen ? "Open now" : clock.closeLabel}</strong>
      </div>
      {tape.map((t) => {
        const old = !t.live && daysBehind(t, clock.lastSession) > 1;
        const inner = (
          <>
            <span className={s.text}>
              <span className={s.label}>{t.label}{old && <em> {shortDate(t.asOf)}</em>}</span>
              <span className={s.nums}>
                <span className="t-num">{formatPrice(t.value, t.unit, Math.abs(t.value) >= 1000 ? 0 : t.decimals)}</span>
                <Move value={t.change} unit={t.changeUnit} className={s.move} />
              </span>
            </span>
            <span className={s.spark}><Sparkline points={t.spark} width={46} height={26} days={22} /></span>
          </>
        );
        return t.symbol
          ? <button key={t.key} type="button" className={s.item} onClick={() => onOpen(t.symbol!)}>{inner}</button>
          : <div key={t.key} className={s.item}>{inner}</div>;
      })}
    </div>
  );
}
