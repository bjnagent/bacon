"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Skeleton } from "@/components/ui";
import { LENSES, type LensKey } from "@/lib/lenses";
import { toPoints, type Briefing, type LensSection } from "@/lib/parsers";
import { READ, STANCE_WORD, cap, gist, liveText, paragraphs, undash, type Progress } from "./model";
import { useMedia } from "./useMedia";
import s from "./Reads.module.css";

/** Wide enough for the list and the reading pane side by side. */
export const SPLIT = "(min-width: 1080px)";

const label = (section: LensSection | undefined, state: Progress["state"][LensKey], streaming: boolean): { text: string; quiet: boolean } => {
  if (state === "writing") return { text: "Writing", quiet: true };
  if (section) return { text: STANCE_WORD[section.stance], quiet: section.stance === "limited-data" };
  return streaming ? { text: "Waiting", quiet: true } : { text: "Nothing back", quiet: true };
};

/** One read in full, or as much of it as has been written. */
function Full({ section, writing }: { section: LensSection | undefined; writing: boolean }) {
  if (!section) return <p className={s.text}>No read came back for this one.</p>;
  const text = writing ? toPoints(liveText(section.body)) : paragraphs(section);
  return (
    <>
      <div className={s.text}>
        {!writing && <p><strong>{STANCE_WORD[section.stance]}.</strong> {undash(text[0] ?? "")}</p>}
        {(writing ? text : text.slice(1)).map((p, i, all) => <p key={i}>{undash(p)}{writing && i === all.length - 1 && <span className={s.caret} aria-hidden="true" />}</p>)}
        {writing && !text.length && <Skeleton lines={2} />}
      </div>
      {section.verify && <p className={s.verify}><strong>Check it yourself:</strong> {cap(undash(section.verify))}</p>}
    </>
  );
}

/**
 * The eight reads. All eight rows are on screen from the first second of a run
 * and each turns from what it will look at into what it found, so the wait is
 * something to read. Wide screens keep one open beside the list (while it runs,
 * the one being written); phones open them in place.
 */
export default function Reads({ briefing, progress, streaming }: { briefing: Briefing | null; progress: Progress; streaming: boolean }) {
  const split = useMedia(SPLIT);
  const [pick, setPick] = useState<LensKey | null>(null);
  const [open, setOpen] = useState<Partial<Record<LensKey, boolean>>>({});
  // After the last read lands the pane stays on it, instead of jumping back up
  // the list under someone reading.
  const [last, setLast] = useState<LensKey | null>(null);
  if (progress.now && progress.now !== last) setLast(progress.now);
  const reading = pick ?? progress.now ?? last ?? (streaming ? null : LENSES[0].key);

  const row = (key: LensKey) => {
    const section = briefing?.lenses[key];
    const state = progress.state[key];
    const st = label(section, state, streaming);
    const text = section && state !== "waiting" ? (state === "writing" ? liveText(section.body).replace(/\s+/g, " ") : gist(section.body)) : "";
    return { section, state, st, line: undash(text) || READ[key].about };
  };

  const inner = (key: LensKey, r: ReturnType<typeof row>, chevron: boolean) => (
    <>
      <span className={s.name}>{READ[key].name}</span>
      <span className={s.stance} data-quiet={r.st.quiet || undefined}>
        {r.st.text}{chevron && <ChevronDown className={s.chev} aria-hidden="true" />}
      </span>
      <span className={s.gist}>{r.line}</span>
    </>
  );

  return (
    <div className={s.reads} data-split={split || undefined} data-running={streaming || undefined}>
      <div aria-busy={streaming}>
        {LENSES.map(({ key }) => {
          const r = row(key);
          const now = r.state === "writing" || undefined;
          const waiting = streaming && r.state === "waiting";
          if (waiting) return <div key={key} className={s.row} data-read={key} data-waiting="">{inner(key, r, false)}</div>;
          if (split) {
            return (
              <button key={key} type="button" className={s.row} data-read={key} data-now={now} aria-current={reading === key || undefined} onClick={() => setPick(key)}>
                {inner(key, r, false)}
              </button>
            );
          }
          const isOpen = !!open[key];
          return (
            <div key={key} className={s.item} data-read={key}>
              <button type="button" className={s.row} data-now={now} aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [key]: !isOpen }))}>{inner(key, r, true)}</button>
              {isOpen && <div className={s.body}><Full section={r.section} writing={!!now} /></div>}
            </div>
          );
        })}
      </div>
      {split && (
        <div className={s.pane}>
          <div>
            {reading ? (
              <article aria-label={READ[reading].name}>
                <h3 className={s.title}>{READ[reading].name}</h3>
                <p className={s.about}>{READ[reading].about}</p>
                <Full section={briefing?.lenses[reading]} writing={progress.state[reading] === "writing"} />
              </article>
            ) : (
              <p className={s.about}>Each read opens here as it is written.</p>
            )}
          </div>
        </div>
      )}
      <p className="sr-only" role="status">
        {streaming && last && progress.done > 0 ? `${progress.done} of 8 reads finished` : ""}
      </p>
    </div>
  );
}
