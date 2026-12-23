"use client";

import { useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { AreaPicture } from "@/components/charts/AreaPicture";
import type { DailyBrief, Idea, MarketResponse } from "@/lib/marketTypes";
import { shortName } from "@/lib/displayName";
import { countsLine, greeting, localDateLabel, LONG_HEADLINE, marketLine, standout } from "./brief";
import s from "./Hero.module.css";

/**
 * The top of Today: hello, the day in one line, and what is different since the
 * reader was last here. On a wide screen the thing that moved most is drawn
 * beside it, because a line going up says "oil jumped" faster than the words.
 */
export default function Hero({ brief, market, now, writing, note, onIdea, onName }: {
  brief: DailyBrief | null;
  market: MarketResponse | null;
  now: number;
  /** Text for the line shown while a brief is being written. */
  writing?: string | null;
  /** A quiet line under the read (house brief). */
  note?: ReactNode;
  onIdea: (idea: Idea) => void;
  onName: (symbol: string, cls: string) => void;
}) {
  const [more, setMore] = useState(false);
  const items = brief?.items ?? [], changes = brief?.changes ?? null, tape = market?.tape ?? [];
  const written = brief?.headline ?? "";
  // A headline that runs to four lines isn't one. The figures make a better
  // first line, and the desk's sentence opens the read instead.
  const plain = !writing && (!written || written.length > LONG_HEADLINE) ? marketLine(tape) : null;
  const headline = plain ?? (written || (writing ? "Writing today’s brief" : "Today"));
  const read = [plain && written ? `${written}.` : "", brief?.read ?? ""].filter(Boolean).join(" ");
  const long = read.length > 190;
  const star = standout(tape);

  const killed = (changes?.killed ?? []).slice(0, 2);
  const counts = changes ? countsLine(changes, items.filter((i) => i.status === "changed").length) : "";

  return (
    <section className={s.hero} aria-label="Today’s read">
      <div className={s.words}>
        <p className={s.date}>{now ? `${greeting(now)} · ${localDateLabel(now)}` : " "}</p>
        <h1 className={s.headline} data-long={headline.length > LONG_HEADLINE || undefined}>{headline}</h1>
        {writing && <p className={s.writing} role="status"><span className="ui-spinner" aria-hidden="true" />{writing}</p>}
        {read && (
          <p className={s.read}>
            <span className={long && !more ? s.clamp : undefined}>{read}</span>
            {long && <button type="button" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Less" : "More"}</button>}
          </p>
        )}
        {!writing && (killed.length > 0 || counts) && (
          <ul className={s.chips}>
            {killed.map((k) => (
              <li key={k.ticker}>
                <button type="button" className={s.chip} data-loud onClick={() => { const it = items.find((i) => i.symbol && i.symbol === k.symbol); if (it) onIdea(it); else onName(k.symbol ?? k.ticker, ""); }}>
                  <TriangleAlert aria-hidden="true" />{shortName(k.symbol ?? k.ticker)} looks wrong now
                </button>
              </li>
            ))}
            {counts && <li className={s.chip}>{counts}</li>}
          </ul>
        )}
        {note && <div className={s.note}>{note}</div>}
      </div>
      {star && !writing && (
        <div className={s.picture}>
          <AreaPicture points={star.spark} height={150} days={30} tone="ink" />
          <p>{star.label}, last {star.spark.length} days</p>
        </div>
      )}
    </section>
  );
}
