"use client";

import { useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui";
import { LENSES } from "@/lib/lenses";
import type { Briefing } from "@/lib/parsers";
import { formatPrice, type PriceSeries } from "@/lib/marketTypes";
import type { AnalysisMeta } from "@/lib/analysisStore";
import { auditBriefingText } from "@/lib/verify";
import {
  GAP_COPY, cap, clockOf, countStances, detailLabel, isEstimate, parseEstimates, stancesSoFar, undash, verdictParts, verdictSentence,
  type Estimates, type Progress,
} from "./model";
import { shortDate } from "./name";
import s from "./Verdict.module.css";

function Pips({ n }: { n: number }) {
  return (
    <span className={s.pips} role="img" aria-label={`Conviction ${n} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => <i key={i} data-on={i <= n || undefined} />)}
    </span>
  );
}

/** Bacon's three cases on one line, with the price now among them. */
function EstimateScale({ est, series, written }: { est: Estimates; series: PriceSeries; written: string }) {
  const all = [...est.points.map((p) => p.level), series.last];
  const lo = Math.min(...all), hi = Math.max(...all);
  const at = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
  const price = (n: number) => formatPrice(n, series.unit, Math.abs(n) >= 1000 ? 0 : series.decimals);
  return (
    <div>
      <h3 className={s.estTitle}>Where Bacon thinks it could be in 12 months</h3>
      <div className={s.scale} aria-hidden="true">
        {est.points.map((p) => <span key={p.key} className={s.tickm} style={{ left: at(p.level) }} />)}
        <span className={s.nowm} style={{ left: at(series.last) }} />
      </div>
      <dl className={s.ends}>
        {est.points.map((p, i) => <div key={p.key} style={i === 1 ? { left: `clamp(33%, ${at(p.level)}, 67%)` } : undefined}><dt>{p.name}</dt><dd className="t-num">{price(p.level)}</dd></div>)}
      </dl>
      <p className={s.why}>Estimates written {written}. The dot is the price now, {price(series.last)}.{est.why ? ` ${cap(undash(est.why)).replace(/\s*\(est\.?\)\s*$/i, "").replace(/([^.!?])$/, "$1.")}` : ""}</p>
    </div>
  );
}

/** Seconds since this run started, from the clock and not from a script. */
function Elapsed() {
  const [ms, setMs] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setMs(Date.now() - t0), 500);
    return () => clearInterval(id);
  }, []);
  return <span className="t-num" role="timer">{clockOf(ms)}</span>;
}

/**
 * The answer first: the call as a sentence, why, and where it could go. While
 * the analysis is being written the same three places say what is happening,
 * so the page fills in and never jumps.
 */
export function Verdict({ briefing, meta, series, progress, streaming, epoch }: {
  briefing: Briefing | null;
  meta: AnalysisMeta | null;
  series: PriceSeries | null;
  progress: Progress;
  streaming: boolean;
  epoch: number;
}) {
  const v = useMemo(() => verdictParts(briefing?.VERDICT), [briefing?.VERDICT]);
  const stances = useMemo(() => stancesSoFar(briefing, !streaming), [briefing, streaming]);
  const estLine = v.details.find((d) => isEstimate(d.label));
  const est = useMemo(() => (estLine && !streaming ? parseEstimates(estLine.value, series, meta?.generatedAt) : null), [estLine, series, meta?.generatedAt, streaming]);
  const rows = v.details.filter((d) => !(est && d === estLine));
  const called = !!v.headline && (!streaming || !!v.call);

  return (
    <div className={s.top} data-running={(streaming && !called) || undefined}>
      <div>
        <h3 className={s.call} aria-live="polite">{called ? verdictSentence(v) : streaming ? progress.stage : "No call came back this time"}</h3>
        <p className={s.under}>
          {called && v.conviction != null && <Pips n={v.conviction} />}
          {streaming && !called
            ? <span>{progress.done ? `${progress.done} of 8 reads in` : "Eight reads, then a verdict"}. <Elapsed key={epoch} /> so far, usually about a minute.</span>
            : <span>{countStances(stances) && `The eight reads: ${countStances(stances)}`}</span>}
        </p>
        {briefing?.SUMMARY ? <p className={s.summary}>{undash(briefing.SUMMARY)}</p> : streaming ? <Skeleton lines={3} style={{ marginTop: 18, maxWidth: 560 }} /> : null}
        {briefing?.BOTTOMLINE && <p className={s.summary}>{undash(briefing.BOTTOMLINE)}</p>}
      </div>

      <div className={s.side}>
        {streaming && !called ? (
          // Holds the room the answer will take, and says what is coming.
          <>
            <dl className={`${s.facts} ${s.coming}`}>
              <div style={{ display: "contents" }}><dt>In 12 months</dt><dd>Three prices: badly, most likely, well</dd></div>
              <div style={{ display: "contents" }}><dt>Getting in</dt><dd>Now, or a level to wait for</dd></div>
              <div style={{ display: "contents" }}><dt>Wrong if</dt><dd>What would prove the call wrong</dd></div>
            </dl>
            <p className={s.stay}>These come with the verdict. It keeps going if you switch tabs.</p>
          </>
        ) : (
          <>
            {est && series && <EstimateScale est={est} series={series} written={shortDate(meta?.generatedAt ?? series.asOf)} />}
            {(rows.length > 0 || v.notes.length > 0) && (
              <dl className={s.facts}>
                {rows.map((d) => (
                  <div key={d.label} style={{ display: "contents" }}><dt>{detailLabel(d.label)}</dt><dd>{cap(undash(d.value))}</dd></div>
                ))}
                {v.notes.length > 0 && <><dt>Also</dt><dd>{cap(undash(v.notes.join(" ")))}</dd></>}
              </dl>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** What this run had to do without. Said before the reads, because it changes how to take them. */
export function Gaps({ meta, name }: { meta: AnalysisMeta | null; name: string }) {
  const gaps = meta?.gaps ?? [];
  if (!gaps.length) return null;
  return (
    <div className={`${s.checks} ${s.gap}`} role="note">
      <p>
        <strong>Some data was missing from this run.</strong>{" "}
        {gaps.map((g) => GAP_COPY[g](name)).join(" ")}{" "}
        Those reads used web search instead, so check any figure before you rely on it.
      </p>
    </div>
  );
}

/** Every hard figure in the text, checked for a source next to it. */
export function FigureCheck({ briefing, done }: { briefing: Briefing | null; done: boolean }) {
  // Only once it's complete: mid-stream it would re-scan the text every frame
  // to report numbers that are still moving.
  const audit = useMemo(() => {
    if (!done || !briefing) return null;
    return auditBriefingText({ summary: briefing.SUMMARY, bottomline: briefing.BOTTOMLINE, lensBodies: LENSES.map((l) => briefing.lenses[l.key]?.body || "") });
  }, [briefing, done]);
  if (!audit?.total) return null;
  const n = audit.flagged.length;
  if (!n) {
    return (
      <div className={s.checks}>
        <p>{audit.total === 1 ? "The one figure in this text names its source or is marked as an estimate." : `All ${audit.total} figures in this text name a source or are marked as estimates.`} Still check the ones that matter to you.</p>
      </div>
    );
  }
  return (
    <div className={s.checks}>
      <p>
        <strong>{n} of {audit.total} figure{audit.total === 1 ? "" : "s"} in this text {n === 1 ? "has" : "have"} no source beside {n === 1 ? "it" : "them"}.</strong>{" "}
        Check {n === 1 ? "it" : "those"} before relying on {n === 1 ? "it" : "them"}.
      </p>
      <details>
        <summary>Show {n === 1 ? "it" : "them"}</summary>
        <ul>
          {audit.flagged.slice(0, 8).map((f, i) => <li key={i}><strong>{f.figure}</strong> in “{undash(f.snippet)}”</li>)}
          {n > 8 && <li>and {n - 8} more</li>}
        </ul>
      </details>
    </div>
  );
}

/** A response that didn't parse as a briefing: shown as written, never dropped. */
export function RawFallback({ text }: { text: string }) {
  return (
    <>
      <div className={`${s.checks} ${s.gap}`} role="note"><p>This one didn’t come back in the usual shape, so it’s shown as written.</p></div>
      <div className={s.raw}>{text}</div>
    </>
  );
}
