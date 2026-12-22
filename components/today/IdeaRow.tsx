"use client";

import { Move, PriceText } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import type { Idea, PriceSeries } from "@/lib/marketTypes";
import { tickerTag } from "@/lib/displayName";
import { sinceFlag, standing } from "./brief";
import s from "./Ideas.module.css";

const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * One idea, one line: what it is, the call, and how it has gone. The detail
 * lives one tap away, so five ideas fit on a phone screen.
 */
export default function IdeaRow({ idea, series, selected, tag, onSelect }: {
  idea: Idea;
  series: PriceSeries | null;
  selected: boolean;
  /** Replaces "New" / "Day 4" (the example brief says "Example"). */
  tag?: string;
  onSelect?: () => void;
}) {
  const move = sinceFlag(idea, series);
  const tick = tickerTag(idea.ticker, idea.name);
  const body = (
    <>
      <span className={s.what}>
        <span className={s.name}>{idea.name || idea.ticker || "…"}{tick && <span className={`ui-ticker ${s.tick}`}>{tick}</span>}</span>
        <span className={s.call}>
          {idea.verb && <strong>{idea.verb}.</strong>} {sentence(idea.hook)}
        </span>
      </span>
      {series ? <Sparkline points={series.points} from={idea.status === "new" ? null : idea.firstFlagged} width={72} height={34} /> : null}
      <span className={s.px}>
        {series && <PriceText series={series} className={s.last} />}
        {idea.status !== "new" && move
          ? <span><Move value={move.pct} /><span className="sr-only"> since flagged</span></span>
          : <span className={s.stand} data-new={(!tag && idea.status === "new") || undefined}>{tag ?? standing(idea)}</span>}
      </span>
    </>
  );
  if (!onSelect) return <div className={s.row} data-bare={!series || undefined}>{body}</div>;
  return <button type="button" className={s.row} data-bare={!series || undefined} aria-current={selected || undefined} onClick={onSelect}>{body}</button>;
}
