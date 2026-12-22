"use client";

import type { ReactNode } from "react";
import { Bookmark, MessageCircle, Share, TriangleAlert } from "lucide-react";
import { asOfLabel, Button, IconButton, Move, PriceText } from "@/components/ui";
import { PriceChart } from "@/components/charts/PriceChart";
import { formatPrice, type Idea, type MarketClock, type PriceSeries } from "@/lib/marketTypes";
import { tickerTag } from "@/lib/displayName";
import { evaluateTrigger } from "@/lib/triggers";
import { callIt, sentence, sinceFlag, standing, triggerView } from "./brief";
import s from "./Ideas.module.css";

const shortDate = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <><dt>{label}</dt><dd>{children}</dd></>;
}

/** The sentence that says where this idea stands, in numbers it can back up. */
function StandingLine({ idea, series }: { idea: Idea; series: PriceSeries | null }) {
  const move = sinceFlag(idea, series);
  if (idea.status === "new") return <p className={s.standing}><strong>New today.</strong></p>;
  return (
    <p className={s.standing}>
      <strong>{standing(idea)}.</strong>{" "}
      {move && series
        ? <>Flagged {shortDate(idea.firstFlagged)} at {formatPrice(move.from, series.unit, series.decimals)}, <Move value={move.pct} /> since.</>
        : idea.firstFlagged ? <>First flagged {shortDate(idea.firstFlagged)}.</> : null}
    </p>
  );
}

/**
 * One idea in full: the price and where it usually goes, the case in a
 * sentence, the signals behind it, and the two conditions that would settle it.
 */
export default function IdeaDetail({ idea, series, clock, tracked, inert, onOpen, onTrack, onAsk, onShare }: {
  idea: Idea;
  series: PriceSeries | null;
  clock: MarketClock | null;
  tracked: boolean;
  /** Still being written, or an example: no actions. */
  inert?: boolean;
  onOpen?: () => void;
  onTrack?: () => void;
  onAsk?: () => void;
  onShare?: () => void;
}) {
  // Deterministic: has this call's own level been reached by the current price?
  const trig = series ? evaluateTrigger({ action: idea.verb, entry: idea.entry, target: idea.target, stop: idea.stop } as Parameters<typeof evaluateTrigger>[0], series.last) : null;
  const tv = trig ? triggerView(trig) : null;
  const sym = callIt(idea);
  const tick = tickerTag(idea.ticker, idea.name);
  const flaggedInChart = idea.status !== "new" && !!idea.firstFlagged;

  return (
    <article className={s.detail} aria-label={idea.name}>
      <header>
        <h3 className={s.title}>{idea.name || idea.ticker}</h3>
        {series ? (
          <p className={s.quote}>
            {tick && <span className="ui-ticker">{tick}</span>}
            <PriceText series={series} className={s.big} />
            <Move value={series.changePct} />
            <span className={s.asof}>{asOfLabel(series, clock)}</span>
          </p>
        ) : tick ? <p className={s.quote}><span className="ui-ticker">{tick}</span></p> : null}
      </header>

      {tv && (
        <p className={s.trigger} data-tone={tv.tone} role="status">
          <TriangleAlert aria-hidden="true" /><span><strong>{tv.title}.</strong> {tv.body}</span>
        </p>
      )}

      <div>
        {!inert && <StandingLine idea={idea} series={series} />}
        <p className={s.case}>
          {idea.verb && <strong>{idea.verb}. </strong>}{idea.thesis}
        </p>
      </div>

      {series && <PriceChart series={series} height={216} marks={flaggedInChart ? [{ date: idea.firstFlagged, label: `Flagged ${shortDate(idea.firstFlagged)}` }] : []} />}

      <dl className={s.facts}>
        {idea.signals.length > 0 && (
          <Fact label="Why now"><ul className={s.signals}>{idea.signals.map((x, i) => <li key={i}>{x}</li>)}</ul></Fact>
        )}
        {idea.confirm && <Fact label="Confirms it">{idea.confirm}</Fact>}
        {idea.kill && <Fact label="Kills it">{idea.kill}</Fact>}
        {idea.target && <Fact label="Target">{sentence(idea.target)}</Fact>}
        {idea.horizon && <Fact label="Time frame">{idea.horizon}</Fact>}
        {idea.entry && <Fact label="Entry">{idea.entry}</Fact>}
        {idea.stop && <Fact label="Stop">{idea.stop}</Fact>}
        {idea.size && <Fact label="Size">{idea.size}</Fact>}
      </dl>

      {!inert && (
        <footer className={s.actions}>
          <Button variant="primary" onClick={onOpen}>Open {sym}</Button>
          <Button icon={<Bookmark fill={tracked ? "var(--yolk)" : "none"} />} aria-pressed={tracked} onClick={onTrack}>{tracked ? "Tracking" : "Track"}</Button>
          <span className="spacer" />
          <IconButton label={`Ask Bacon about ${sym}`} onClick={onAsk}><MessageCircle /></IconButton>
          <IconButton label="Share" onClick={onShare}><Share /></IconButton>
        </footer>
      )}
    </article>
  );
}
