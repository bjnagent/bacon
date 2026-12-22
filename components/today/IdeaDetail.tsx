"use client";

import { Bookmark, Check, MessageCircle, Share, TriangleAlert, X } from "lucide-react";
import { asOfLabel, AssetTile, Button, DayMove, IconButton, Move, PriceText } from "@/components/ui";
import { PriceChart } from "@/components/charts/PriceChart";
import { formatPrice, type Idea, type MarketClock, type PriceSeries } from "@/lib/marketTypes";
import { tickerTag } from "@/lib/displayName";
import { evaluateTrigger } from "@/lib/triggers";
import { figureFirst, kindOf, sinceFlag, standing, triggerView } from "./brief";
import type { IdeaActions } from "./Ideas";
import { StancePill } from "./StancePill";
import s from "./IdeaDetail.module.css";

const shortDate = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

/** One figure of the plan: the number large, the reasoning under it. */
function Figure({ label, text }: { label: string; text: string }) {
  const { main, note } = figureFirst(text);
  return <div className={s.figure} data-long={!main || undefined}><dt>{label}</dt><dd>{main && <strong>{main}</strong>}{note && <span>{note}</span>}</dd></div>;
}

/** The sentence that says where this idea stands, in numbers it can back up. */
function StandingLine({ idea, series }: { idea: Idea; series: PriceSeries | null }) {
  const move = sinceFlag(idea, series);
  if (idea.status === "new") return <>New today</>;
  return (
    <>
      {standing(idea)}
      {move && series
        ? <>. Flagged {shortDate(idea.firstFlagged)} at {formatPrice(move.from, series.unit, series.decimals)}, <Move value={move.pct} /> since.</>
        : idea.firstFlagged ? <>. First flagged {shortDate(idea.firstFlagged)}.</> : null}
    </>
  );
}

/**
 * One idea in full: the price and where it usually goes, the case, the reasons,
 * what would settle it either way, and the plan's figures.
 */
export default function IdeaDetail({ idea, series, clock, example }: {
  idea: Idea;
  series: PriceSeries | null;
  clock: MarketClock | null;
  /** Generic companies: no standing, and nothing to price. */
  example?: boolean;
}) {
  // Deterministic: has this call's own level been reached by the current price?
  const trig = series ? evaluateTrigger({ action: idea.verb, entry: idea.entry, target: idea.target, stop: idea.stop } as Parameters<typeof evaluateTrigger>[0], series.last) : null;
  const tv = trig ? triggerView(trig) : null;
  const name = idea.name || idea.ticker;
  const flagged = idea.status !== "new" && !!idea.firstFlagged;
  const plan: [string, string | undefined][] = [["Target", idea.target], ["Time frame", idea.horizon], ["Get in", idea.entry], ["Get out", idea.stop], ["How much", idea.size]];

  return (
    <article className={s.detail} aria-label={name}>
      <header className={s.head}>
        <AssetTile symbol={idea.symbol ?? idea.ticker} cls={idea.cls} name={name} size={56} />
        <div className={s.who}>
          <h2 className={s.title}>{name}</h2>
          <p className={s.sub}>{[tickerTag(idea.ticker, name), kindOf(idea, series)].filter(Boolean).join(" · ")}</p>
        </div>
      </header>

      {series && (
        <div>
          <p className={s.quote}>
            <PriceText series={series} className={s.big} />
            <DayMove series={series} />
            <span className={s.asof}>{asOfLabel(series, clock)}</span>
          </p>
          <PriceChart series={series} height={210} marks={flagged ? [{ date: idea.firstFlagged, label: `Flagged ${shortDate(idea.firstFlagged)}` }] : []} />
        </div>
      )}

      {tv && (
        <p className={s.trigger} data-tone={tv.tone} role="status">
          <TriangleAlert aria-hidden="true" /><span><strong>{tv.title}.</strong> {tv.body}</span>
        </p>
      )}

      <div className={s.case}>
        {(idea.verb || !example) && <p className={s.tags}><StancePill verb={idea.verb} large />{!example && <span><StandingLine idea={idea} series={series} /></span>}</p>}
        <p className={s.thesis}>{idea.thesis}</p>
      </div>

      {idea.signals.length > 0 && (
        <section>
          <h3 className={s.h}>Why now</h3>
          <ul className={s.signals}>{idea.signals.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </section>
      )}

      {(idea.confirm || idea.kill) && (
        <div className={s.tests}>
          {idea.confirm && <section><h3><Check aria-hidden="true" />Right if</h3><p>{idea.confirm}</p></section>}
          {idea.kill && <section data-wrong><h3><X aria-hidden="true" />Wrong if</h3><p>{idea.kill}</p></section>}
        </div>
      )}

      {plan.some(([, v]) => v) && (
        <section>
          <h3 className={s.h}>The plan</h3>
          <dl className={s.plan}>{plan.map(([k, v]) => v && <Figure key={k} label={k} text={v} />)}</dl>
        </section>
      )}
    </article>
  );
}

/** What you can do with an idea, always in reach at the foot of its sheet. */
export function IdeaActionsBar({ idea, actions }: { idea: Idea; actions: IdeaActions }) {
  const tracked = actions.isTracked(idea);
  // A theme has no page, price or ticker behind it: you can only talk about it.
  if (!idea.symbol) {
    return (
      <div className={s.actions}>
        <Button variant="yolk" icon={<MessageCircle />} onClick={() => actions.onAsk(idea)}>Ask which stocks fit</Button>
        <span className="spacer" />
        <IconButton label="Share" onClick={() => actions.onShare(idea)}><Share /></IconButton>
      </div>
    );
  }
  return (
    <div className={s.actions}>
      <Button variant="primary" onClick={() => actions.onOpen(idea)}>See more</Button>
      <Button variant="tonal" icon={<Bookmark fill={tracked ? "var(--yolk)" : "none"} />} aria-pressed={tracked} onClick={() => actions.onTrack(idea)}>{tracked ? "Following" : "Follow"}</Button>
      <span className="spacer" />
      <IconButton label={`Ask Bacon about ${idea.name}`} onClick={() => actions.onAsk(idea)}><MessageCircle /></IconButton>
      <IconButton label="Share" onClick={() => actions.onShare(idea)}><Share /></IconButton>
    </div>
  );
}
