import { tickerTag } from "@/lib/displayName";
import Link from "next/link";
import type { AgedBrief as Aged, AgedIdea } from "@/lib/agedBrief";
import { formatMove } from "@/lib/marketTypes";
import { IconChevronDown } from "./icons";
import m from "./Marketing.module.css";
import s from "./AgedBrief.module.css";

// The landing page's picture of the product: one real past brief and what each
// of its ideas has done since, beside the S&P 500 over the same days.
// Presentation only: which brief, which ideas and which figures are all decided
// in lib/agedBrief, by date.
//
// Colour means right or wrong, never up or down: an "Avoid" that rose is a miss,
// so its bar is red. The figures stay plain.

const date = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
const day = (iso: string) => date(iso, { month: "short", day: "numeric" });

const OUTCOME: Record<AgedIdea["outcome"], string> = {
  right: "Right so far",
  wrong: "Wrong so far",
  watch: "No call made",
  unpriced: "Not priced",
};

/** Maps a move to a place on the shared scale, 0 to 100. */
function scaleFor(b: Aged): (v: number) => number {
  const all = [0, b.bench, ...b.ideas.map((i) => i.move ?? 0)];
  const lo = Math.min(...all), hi = Math.max(...all);
  const pad = (hi - lo) * 0.04 || 1;
  return (v) => ((v - lo + pad) / (hi - lo + 2 * pad)) * 100;
}

function Bar({ idea: { move, outcome }, at, bench }: { idea: AgedIdea; at: (v: number) => number; bench: number }) {
  const zero = at(0);
  return (
    <span className={s.track} aria-hidden="true">
      <i className={s.zero} style={{ left: `${zero}%` }} />
      {move != null && (
        <i className={s.bar} data-dir={move >= 0 ? "up" : "down"} data-outcome={outcome} style={{ left: `${Math.min(zero, at(move))}%`, width: `${Math.abs(at(move) - zero)}%` }} />
      )}
      <i className={s.bench} style={{ left: `${at(bench)}%` }} />
    </span>
  );
}

function Row({ idea, brief, at }: { idea: AgedIdea; brief: Aged; at: (v: number) => number }) {
  return (
    <details className={s.idea}>
      <summary className={s.row}>
        <span className={s.what}>
          <span className={s.name}>{idea.name}{tickerTag(idea.ticker, idea.name) && <span className={`ui-ticker ${s.tick}`}>{tickerTag(idea.ticker, idea.name)}</span>}</span>
          <span className={s.call}>{idea.verb && <strong>{idea.verb}</strong>}{idea.verb && idea.hook ? ": " : ""}{idea.hook}</span>
        </span>
        <Bar idea={idea} at={at} bench={brief.bench} />
        <span className={s.result}>
          {idea.move != null && <span className={s.move}>{formatMove(idea.move)}</span>}
          <span className={s.outcome} data-outcome={idea.outcome}>{OUTCOME[idea.outcome]}</span>
        </span>
        <IconChevronDown className={s.chev} />
      </summary>
      <div className={s.more}>
        {idea.thesis && <p>{idea.thesis}</p>}
        {idea.kill && <p><strong>Wrong if:</strong> {idea.kill}</p>}
      </div>
    </details>
  );
}

export function AgedBrief({ brief }: { brief: Aged }) {
  const at = scaleFor(brief);
  const benchAt = at(brief.bench);
  return (
    <div>
      <p className={s.tag}>
        A real brief, from {date(brief.briefDate, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}. Open an idea to see why, and what would prove it wrong.
      </p>
      <div className={s.brief}>
        {brief.headline && <h2 className={s.headline}>{brief.headline}</h2>}
        {brief.read && <p className={s.read}>{brief.read}</p>}

        <div className={s.table}>
          <div className={s.head}>
            <span className={s.window}>{day(brief.briefDate)} to {day(brief.asOf)} close</span>
            <span className={s.scale}>
              <span className={s.benchLabel} style={benchAt > 50 ? { right: `${100 - benchAt}%` } : { left: `${benchAt}%` }} data-side={benchAt > 50 ? "left" : "right"}>
                S&amp;P 500 {formatMove(brief.bench)}
              </span>
            </span>
          </div>
          {brief.ideas.map((idea) => <Row key={idea.id} idea={idea} brief={brief} at={at} />)}
        </div>

        <div className={s.sum}>
          <p>
            {brief.directional > 0 && <>{brief.right} of {brief.directional} {brief.directional === 1 ? "call" : "calls"} {brief.right === 1 ? "has" : "have"} gone the right way so far. </>}
            Bars show each price move over the same days as the S&amp;P 500 (measured with the fund SPY): green for right so far,
            red for wrong.
          </p>
          <p>
            We always show the brief closest to 30 days old, whether it did well or badly.{" "}
            <Link href="/record" className={m.link}>See every graded call</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
