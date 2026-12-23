"use client";

import { Move } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { formatPrice, type MarketResponse, type TapeItem } from "@/lib/marketTypes";
import s from "./MarketStrip.module.css";

const shortDate = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

/** Calendar days between a reading and the last session; a weekend is not "stale". */
function daysBehind(item: TapeItem, lastSession: string): number {
  return (Date.parse(lastSession) - Date.parse(item.asOf.slice(0, 10))) / 86_400_000;
}

/**
 * The market in a row of small cards you can push along. The line under it says
 * when the prices are from; anything older carries its own date instead of
 * borrowing that label.
 */
export default function MarketStrip({ data, loading, onOpen }: { data: MarketResponse | null; loading: boolean; onOpen: (symbol: string) => void }) {
  if (loading && !data) {
    return (
      <div className={s.wrap} aria-hidden="true">
        <div className={s.strip}>{Array.from({ length: 7 }, (_, i) => <div key={i} className={s.card}><span className={`ui-skel ${s.skelA}`} /><span className={`ui-skel ${s.skelB}`} /></div>)}</div>
      </div>
    );
  }
  if (!data?.tape.length) return null;
  const { clock, tape } = data;
  return (
    <div className={s.wrap} role="group" aria-label={`Markets, ${clock.closeLabel}`}>
      <div className={s.strip}>
        {tape.map((t) => {
          const old = !t.live && daysBehind(t, clock.lastSession) > 1;
          const inner = (
            <>
              <span className={s.label}>{t.label}{old && <em> {shortDate(t.asOf)}</em>}</span>
              <span className={s.value}>{formatPrice(t.value, t.unit, Math.abs(t.value) >= 1000 ? 0 : t.decimals)}</span>
              <span className={s.foot}><Move value={t.change} unit={t.changeUnit} /><Sparkline points={t.spark} width={46} height={22} days={22} /></span>
            </>
          );
          return t.symbol
            ? <button key={t.key} type="button" className={s.card} onClick={() => onOpen(t.symbol!)}>{inner}</button>
            : <div key={t.key} className={s.card}>{inner}</div>;
        })}
      </div>
      <p className={s.when}>{clock.isOpen ? "US market open now. Prices are the last close; crypto is live." : `Prices from ${clock.closeLabel.replace(/^Today/, "today").replace(/^Yesterday/, "yesterday")}; crypto is live.`}</p>
    </div>
  );
}
