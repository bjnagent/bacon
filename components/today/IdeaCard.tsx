"use client";

import { Bookmark } from "lucide-react";
import { AssetTile, DayMove, Move, PriceText } from "@/components/ui";
import { AreaPicture } from "@/components/charts/AreaPicture";
import type { Idea, PriceSeries } from "@/lib/marketTypes";
import { tickerTag } from "@/lib/displayName";
import { gist, kindOf, sinceFlag, standing } from "./brief";
import { StancePill } from "./StancePill";
import s from "./Ideas.module.css";

/**
 * One idea at a glance: what it is, how the price looks, the call, the reason in
 * a sentence, and what would prove it wrong. The rest is behind the tap.
 */
export default function IdeaCard({ idea, series, wide, tag, tracked, onSelect, onTrack }: {
  idea: Idea;
  series: PriceSeries | null;
  /** The lead card on a wide screen: words on the left, the picture on the right. */
  wide?: boolean;
  /** Replaces "New" / "Day 4" (the example brief says "Example"). */
  tag?: string;
  tracked?: boolean;
  onSelect?: () => void;
  onTrack?: () => void;
}) {
  const name = idea.name || idea.ticker || "…";
  const move = idea.status !== "new" ? sinceFlag(idea, series) : null;
  const sub = [tickerTag(idea.ticker, name), kindOf(idea, series)].filter(Boolean).join(" · ");
  return (
    <article className={s.card} data-wide={(wide && !!series) || undefined} data-bare={!series || undefined}>
      <header className={s.head}>
        <AssetTile symbol={idea.symbol ?? idea.ticker} cls={idea.cls} name={name} size={46} />
        <div className={s.who}>
          <h3 className={s.name}>{onSelect ? <button type="button" onClick={onSelect}>{name}</button> : name}</h3>
          {sub && <p className={s.sub}>{sub}</p>}
        </div>
        {series && <p className={s.px}><PriceText series={series} className={s.last} /><DayMove series={series} /></p>}
      </header>
      {series && <div className={s.pic}><AreaPicture points={series.points} height={wide ? 168 : 104} /></div>}
      <div className={s.say}>
        <p className={s.tags}>
          <StancePill verb={idea.verb} />
          <span className={s.stand}>{tag ?? standing(idea)}{move && <> · <Move value={move.pct} /> since</>}</span>
        </p>
        <p className={s.gist}>{gist(idea)}</p>
      </div>
      {(idea.kill || onTrack) && (
        <footer className={s.foot}>
          {idea.kill && <p><strong>Wrong if:</strong> {idea.kill}</p>}
          {onTrack && (
            <button type="button" className={`ui-iconbtn${tracked ? " is-on" : ""} ${s.save}`} aria-pressed={!!tracked} aria-label={tracked ? `Following ${name}` : `Follow ${name}`} onClick={onTrack}><Bookmark /></button>
          )}
        </footer>
      )}
    </article>
  );
}
