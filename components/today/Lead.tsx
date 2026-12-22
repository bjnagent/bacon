"use client";

import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { Move } from "@/components/ui";
import type { BriefChanges, DailyBrief, Idea, PriceSeries } from "@/lib/marketTypes";
import type { WatchItem } from "@/components/app/AppContext";
import { shortName } from "@/lib/displayName";
import { biggestSinceFlag, callIt, countsLine, sinceLabel } from "./brief";
import s from "./Lead.module.css";

type Get = (symbol: string | null) => PriceSeries | null;

/** The tracked name that moved most in the last session. */
function topMover(names: WatchItem[], get: Get, except?: string | null): { symbol: string; pct: number } | null {
  let best: { symbol: string; pct: number } | null = null;
  for (const n of names) {
    if (n.symbol === except) continue;
    const pct = get(n.symbol)?.changePct;
    if (pct != null && (!best || Math.abs(pct) > Math.abs(best.pct))) best = { symbol: n.symbol, pct };
  }
  return best;
}

function SinceRow({ children, move, onClick, loud }: { children: ReactNode; move?: number; onClick?: () => void; loud?: boolean }) {
  const body = (
    <>
      <span className={s.rowText}>{children}</span>
      {move != null ? <Move value={move} className={s.rowMove} /> : onClick ? <ArrowRight className={s.rowGo} aria-hidden="true" /> : null}
    </>
  );
  return (
    <li className={loud ? s.loud : undefined}>
      {onClick ? <button type="button" className={s.row} onClick={onClick}>{body}</button> : <div className={s.row}>{body}</div>}
    </li>
  );
}

/**
 * The top of Today: the day's read as a headline, and what changed since the
 * reader was last here. This is the whole brief for someone with ten seconds,
 * so it is type on a solid ground and nothing else.
 */
export default function Lead({ brief, date, now, names, get, writing, note, onIdea, onName }: {
  brief: DailyBrief | null;
  date: string;
  now: number;
  names: WatchItem[];
  get: Get;
  /** Text for the line shown while a brief is being written. */
  writing?: string | null;
  /** A quiet line under the read (house brief, example). */
  note?: ReactNode;
  onIdea: (idea: Idea) => void;
  onName: (symbol: string, cls: string) => void;
}) {
  const changes: BriefChanges | null = brief?.changes ?? null;
  const items = brief?.items ?? [];
  const moved = biggestSinceFlag(items, get);
  // The two rows should say two things, so a name isn't listed twice.
  const mover = topMover(names, get, moved?.idea.symbol);
  const counts = changes ? countsLine(changes, items.filter((i) => i.status === "changed").length) : items.length ? `${items.length} idea${items.length === 1 ? "" : "s"} today` : "";
  const dropped = changes?.dropped ?? [];
  const gone = dropped.length ? `Dropped ${dropped.slice(0, 2).map((d) => d.name || d.ticker).join(" and ")}${dropped.length > 2 ? ` and ${dropped.length - 2} more` : ""}` : "";
  const headline = brief?.headline ?? "";

  return (
    <section className={s.lead} aria-label="Today’s read">
      <div className={s.main}>
        <p className={s.date}>{date || " "}</p>
        {headline
          ? <h1 className={s.headline} data-long={headline.length > 96 || undefined}>{headline}</h1>
          : <h1 className={s.headline}>{writing ? "Writing today’s brief" : "Today"}</h1>}
        {brief?.read && <p className={s.read}>{brief.read}</p>}
        {writing && <p className={s.writing} role="status"><span className="ui-spinner" aria-hidden="true" />{writing}</p>}
        {note && <div className={s.note}>{note}</div>}
      </div>

      {(counts || moved || mover) && !writing && (
        <div className={s.since}>
          <h2 className={s.sinceTitle}>{changes ? `Since ${sinceLabel(changes.since, now)}` : "At a glance"}</h2>
          <ul>
            {(changes?.killed ?? []).slice(0, 2).map((k) => (
              <SinceRow key={k.ticker} loud onClick={() => { const it = items.find((i) => i.symbol && i.symbol === k.symbol); if (it) onIdea(it); else onName(k.ticker, ""); }}>
                <strong>{shortName(k.symbol ?? k.ticker)}</strong> hit its kill condition
              </SinceRow>
            ))}
            {(counts || gone) && <SinceRow>{[counts, gone].filter(Boolean).join(". ")}</SinceRow>}
            {moved && (
              <SinceRow move={moved.move.pct} onClick={() => onIdea(moved.idea)}>
                <strong>{callIt(moved.idea)}</strong> since it was flagged
              </SinceRow>
            )}
            {mover && (
              <SinceRow move={mover.pct} onClick={() => onName(mover.symbol, names.find((n) => n.symbol === mover.symbol)?.asset_class ?? "")}>
                <strong>{shortName(mover.symbol)}</strong>, your biggest mover
              </SinceRow>
            )}
          </ul>
        </div>
      )}
    </section>
  );
}
