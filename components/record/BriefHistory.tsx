"use client";

import { useState } from "react";
import { Button, Move, Sheet, Skeleton } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { oneRefreshHint } from "@/components/watchlist/logic";
import { splitIntro } from "@/lib/briefText";
import { tickerTag } from "@/lib/displayName";
import { VERDICT, activeKills, ideaKey, isPriced, type BriefRow } from "./briefModel";
import { count, fmtDate, fmtDay, fmtWeekday, STAKE, usd, usd0 } from "./recordModel";
import type { BriefHistoryApi } from "./useBriefHistory";
import r from "./Record.module.css";
import s from "./BriefHistory.module.css";

// The daily briefs the calls came from: a line each, and in the sheet every idea
// with what $10,000 in it would be worth, the "how did it age" check, and any
// kill condition the nightly watcher found met.

/**
 * Kill conditions that have been met, said plainly at the top of the screen
 * rather than buried in a row. Only recent ones: the nightly watcher re-checks
 * (and clears) the LATEST brief's alerts, but one on an older brief stays, and
 * after a while it is history, not news. Every alert still marks its brief below
 * and opens in its sheet.
 */
export function KillAlerts({ briefs, onOpen, since }: { briefs: BriefRow[]; onOpen: (id: string) => void; since?: string }) {
  const kills = activeKills(briefs).filter((k) => !since || (k.at ?? k.briefDate).slice(0, 10) >= since);
  if (!kills.length) return null;
  return (
    <div className={r.kills} role="region" aria-label="Ideas that look wrong now">
      {kills.map((k, i) => (
        <div key={`${k.briefId}-${i}`} className={r.kill}>
          <div>
            <p className={r.killTitle}>{ideaKey(k.item)} looks wrong now</p>
            <p className={r.killWhy}>
              {k.item.why ? `${sentence(k.item.why)} ` : ""}From the {fmtDay(k.briefDate)} brief{k.at && k.at.slice(0, 10) !== k.briefDate.slice(0, 10) ? `, checked ${fmtDay(k.at)}` : ""}. Look again before relying on it.
            </p>
          </div>
          <Button size="sm" onClick={() => onOpen(k.briefId)}>Open the brief</Button>
        </div>
      ))}
    </div>
  );
}

const PAGE = 5;

export function BriefHistory({ briefs, api, results }: {
  briefs: BriefRow[];
  api: BriefHistoryApi;
  /** How the calls filed from each day's brief turned out, by date. */
  results?: Map<string, { right: number; settled: number }>;
}) {
  const [limit, setLimit] = useState(PAGE);
  return (
    <div className={r.calls}>
      <ul className={s.list}>
        {briefs.slice(0, limit).map((b) => {
          const t = api.roiFor(b.id)?.totals ?? (b.roi && b.roi.invested ? b.roi : null);
          const judged = b.items.filter((i) => i.verdict);
          const did = results?.get(b.brief_date.slice(0, 10));
          const { headline } = splitIntro(b.intro);
          const facts = [
            count(b.items.length, "idea"),
            did ? (did.settled === 1 ? `Its one settled call was ${did.right ? "right" : "wrong"}` : `${did.right} of ${did.settled} settled calls right`) : null,
            judged.length ? `${judged.filter((i) => i.verdict === "played-out").length} of ${judged.length} played out` : null,
            b.kill_alert?.items?.length ? `${ideaKey(b.kill_alert.items[0])} looks wrong now` : null,
          ].filter(Boolean).join(" · ");
          return (
            <li key={b.id}>
              <button type="button" className={s.row} onClick={() => api.open(b.id)} aria-haspopup="dialog">
                <span className={`${s.day} t-num`}>{fmtDay(b.brief_date)}</span>
                <span className={s.what}>
                  <span className={s.head}>{headline ?? fmtWeekday(b.brief_date)}</span>
                  <span className={s.facts}>{facts}</span>
                </span>
                <span className={s.did}>{t && t.invested ? <><Move value={t.roiPct} /><span className="sr-only"> since that day</span></> : null}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {briefs.length > limit && <Button variant="tonal" onClick={() => setLimit(briefs.length)}>Show all {briefs.length}</Button>}
    </div>
  );
}

/** One line for the whole shelf: what the priced briefs add up to. */
export function briefsLine(score: BriefHistoryApi["score"]): string {
  const parts: string[] = [];
  if (score.pricedDays > 0) {
    parts.push(`${usd0(score.invested)} across the ${count(score.pricedDays, "brief")} priced so far would be worth ${usd0(score.value)}${score.alphaPct != null ? `, ${gapText(score.alphaPct)}` : ""}.`);
  }
  if (score.graded > 0) parts.push(`${score.wins} of ${score.graded} checked ideas played out.`);
  return parts.join(" ") || "Open one to see what its ideas did next.";
}
const gapText = (n: number) => (Math.abs(n) < 0.05 ? "level with the S&P\u00a0500" : `${Math.abs(n).toFixed(1)} points ${n > 0 ? "ahead of" : "behind"} the S&P\u00a0500`);
const sentence = (t: string) => { const x = t.trim(); return /[.!?]$/.test(x) ? x : `${x}.`; };

export function BriefSheet({ briefs, api }: { briefs: BriefRow[]; api: BriefHistoryApi }) {
  const left = useApp().remaining("update");
  const b = api.openId ? briefs.find((x) => x.id === api.openId) ?? null : null;
  const priced = b ? api.roiFor(b.id) : undefined;
  const results = priced?.results ?? [];
  const isPricing = !!b && api.pricing === b.id;
  const isReviewing = !!b && api.reviewing === b.id;
  const err = b ? api.priceError[b.id] : undefined;
  const totals = priced?.totals ?? null;
  const nothingPriced = !!priced && !isPricing && (priced.unavailable || (!totals && !results.some(isPriced)));
  const intro = b ? splitIntro(b.intro) : null;

  return (
    <Sheet
      open={!!b}
      onClose={api.close}
      title={b ? fmtWeekday(b.brief_date) : ""}
      variant="wide"
      initialFocus="sheet"
      footer={b ? (
        <div className={s.actions}>
          <Button variant="primary" loading={isReviewing} onClick={() => api.review(b.id)}>
            {isReviewing ? "Checking what happened" : b.reviewed_at ? "Check again how it aged" : "Check how it aged"}
          </Button>
          <Button loading={isPricing} disabled={!!api.pricing && !isPricing} onClick={() => api.price(b.id)}>
            {isPricing ? "Pricing" : priced ? "Price again" : "Price these ideas"}
          </Button>
          <p className={s.quiet}>{oneRefreshHint(left).replace(/^Uses/, "Checking how it aged uses")}</p>
        </div>
      ) : undefined}
    >
      {b && (
        <div className={s.sheet}>
          <div>
            {intro?.headline && <h2 className={s.title}>{intro.headline}</h2>}
            {intro?.read && <p className={s.intro}>{intro.read}</p>}
          </div>

          {b.kill_alert?.items?.length ? (
            <div className={r.kills} role="region" aria-label="Ideas that look wrong now">
              {b.kill_alert.items.map((k, n) => (
                <div key={n} className={r.kill}><div>
                  <p className={r.killTitle}>{ideaKey(k)} looks wrong now</p>
                  <p className={r.killWhy}>{k.why ? `${sentence(k.why)} ` : ""}{b.kill_alert?.note ? sentence(b.kill_alert.note) : "Look again before relying on it."}</p>
                </div></div>
              ))}
            </div>
          ) : null}

          {totals ? (
            <p className={s.total}>
              {usd0(STAKE)} in each of {count(totals.count, "idea")} is now <strong className="t-num">{usd(totals.value)}</strong>, <Move value={totals.roiPct} />{totals.asOf ? ` as of ${fmtDay(totals.asOf)}` : ""}.
              {totals.spyPct != null && <> The S&amp;P&nbsp;500 moved <Move value={totals.spyPct} /> over the same days.</>}
            </p>
          ) : isPricing ? (
            <div aria-live="polite"><p className={s.quiet}>Pricing {usd0(STAKE)} in each idea at that day&apos;s close.</p><Skeleton lines={2} /></div>
          ) : null}
          {err && <p className={s.total} role="alert">{err}</p>}
          {nothingPriced && <p className={s.quiet}>{priced?.error || "None of this day's ideas could be priced. Each one says why below."}</p>}

          <ol className={s.ideas}>
            {b.items.map((o, i) => {
              const x = results[i];
              const verdict = o.verdict ? VERDICT[o.verdict] : undefined;
              const tag = tickerTag(o.ticker, o.name);
              const said = splitAction(o.action);
              return (
                <li key={i}>
                  <div className={s.ideaHead}>
                    <h3>{o.name}{tag && <span className={`ui-ticker ${s.tick}`}>{tag}</span>}</h3>
                    {isPriced(x) && <Move value={x.roiPct} />}
                  </div>
                  {(o.action || o.target || o.horizon) && (
                    <p className={s.ideaCall}><strong>{said.word}</strong>{said.why && `, ${said.why}`}{[o.target, o.target?.includes(o.horizon) ? "" : o.horizon].filter(Boolean).map((part) => ` · ${part}`)}</p>
                  )}
                  {o.thesis && <p className={s.thesis}>{o.thesis}</p>}
                  {(verdict || o.outcome) && <p className={s.outcome}>{verdict && <strong>{verdict}. </strong>}{o.outcome}</p>}
                  {x && (isPriced(x) ? (
                    <p className={s.basis}>
                      {usd0(x.invested)} is now {usd0(x.value)}.
                      {x.entryClose != null && x.entryDate && x.asOfDate && ` ${x.entryQuote ?? usd(x.entryClose)} on ${fmtDay(x.entryDate)}, ${x.asOfQuote ?? usd(x.asOfClose ?? 0)} on ${fmtDay(x.asOfDate)}.`}
                    </p>
                  ) : <p className={s.basis}>Not priced{x.skipped ? `: ${plain(x.skipped)}` : ""}.</p>)}
                </li>
              );
            })}
          </ol>

          <p className={s.quiet}>
            Each figure is {usd0(STAKE)} at the close on the day of the brief, valued at the latest close{totals?.asOf ? ` (${fmtDate(totals.asOf)})` : ""}. No dividends or fees.
            {b.reviewed_at ? " The notes on how ideas aged are summaries of public reporting, not a measure of performance." : ""}
          </p>
        </div>
      )}
    </Sheet>
  );
}

/** "Buy — cold weather meets export demand" as the call and why, without the dash. */
function splitAction(action: string | undefined): { word: string; why: string } {
  const [word, ...rest] = (action ?? "").split(/\s+[—–-]\s+/);
  return { word, why: rest.join(", ") };
}

/** The pricing route's reasons, without their dashes or a trailing stop. */
const plain = (t: string) => t.replace(/\s+—\s+/g, ", ").replace(/\.$/, "");

export function BriefHistorySkeleton() {
  return (
    <div className={s.list} aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className={s.row}>
          <span className="ui-skel" style={{ height: 13, width: 44 }} />
          <span className={s.what}><span className="ui-skel" style={{ display: "block", height: 15, width: `${72 - i * 9}%` }} /><span className="ui-skel" style={{ display: "block", height: 11, width: "34%", marginTop: 8 }} /></span>
        </div>
      ))}
    </div>
  );
}
