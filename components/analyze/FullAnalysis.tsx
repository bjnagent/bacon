"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CircleAlert, RefreshCw, WifiOff } from "lucide-react";
import { Button, Callout, Section, Skeleton } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { ago } from "@/components/today/brief";
import { openPaywall, type PaywallRequest } from "@/lib/client/paywall";
import { PLANS } from "@/lib/plans";
import type { PriceSeries } from "@/lib/marketTypes";
import { isUsableBriefing, type AnalysisListItem, type ExtraKey } from "@/lib/analysisStore";
import DeepTools from "./DeepTools";
import Reads from "./Reads";
import { FigureCheck, Gaps, RawFallback, Verdict } from "./Verdict";
import { TOOL_BY_KEY, progressOf, verdictWord } from "./model";
import { shortDate } from "./name";
import type { useAllowance } from "./useAllowance";
import type { useAnalysis } from "./useAnalysis";
import s from "./Verdict.module.css";

/**
 * The deep analysis as one section of the page: what it is and what it costs,
 * the run as it is written, then the answer and four ways to push on it.
 */
export default function FullAnalysis({ api, name, asset, cls, series, allowance, older, unsure, now }: {
  api: ReturnType<typeof useAnalysis>;
  /** What to call it to a person. */
  name: string;
  /** What to call it to the analysis route. */
  asset: string;
  cls: string;
  series: PriceSeries | null;
  allowance: ReturnType<typeof useAllowance>;
  /** A run of this name too old to reopen by itself. */
  older: AnalysisListItem | null;
  /** Still finding out whether this is a name at all: offer nothing to spend yet. */
  unsure: boolean;
  now: number;
}) {
  const app = useApp();
  const { refreshMe } = app;
  const { state, run, retry, runTool, openRun } = api;
  const { phase, meta, briefing, body, extras, tools, error, epoch } = state;

  const streaming = phase === "streaming";
  const done = phase === "ready";
  const usable = !!briefing && isUsableBriefing(briefing);
  const showReport = streaming || (!!briefing && (usable || phase === "error"));
  const progress = useMemo(() => progressOf(body, !!meta, streaming), [body, meta, streaming]);

  // ---- the four questions ----------------------------------------------------
  const [tool, setTool] = useState<ExtraKey | null>(null);
  const runAsset = meta?.query || asset;
  // The questions are about the listing the report is on, whatever was typed to find it.
  const toolAsset = meta?.verified ? meta.symbol : runAsset;
  const tryTool = useCallback((key: ExtraKey) => {
    const t = TOOL_BY_KEY[key];
    if (!meta || phase !== "ready" || !usable || extras[key] || tools[key].loading || tools[key].error) return;
    if (!app.can(t.feature)) return;
    void runTool(key, meta, toolAsset).then(() => void refreshMe());
  }, [meta, phase, usable, extras, tools, app, runTool, toolAsset, refreshMe]);
  const toggleTool = (key: ExtraKey) => {
    const next = tool === key ? null : key;
    setTool(next);
    if (next) tryTool(next);
  };
  // A question opened mid-run is asked as soon as the reads are in.
  useEffect(() => {
    if (!tool || phase !== "ready") return;
    const t = setTimeout(() => tryTool(tool), 0);
    return () => clearTimeout(t);
  }, [tool, phase, tryTool]);

  // ---- running it --------------------------------------------------------------
  const runNow = () => void run({ asset, cls });
  const again = () => {
    if (allowance?.out) { allowance.upgrade(); return; }
    setTool(null);
    void run({ asset: runAsset, cls: meta?.assetClass ?? cls, force: true });
  };

  const written = meta && done ? ago(meta.generatedAt, now) : null;
  const sub = streaming ? "Being written now"
    : written ? `Written ${written}${meta?.shared ? ", shared from another member’s run" : ""}${allowance && !allowance.out ? `` : ""}`
      : undefined;

  return (
    <>
      <Section
        title="Full report"
        sub={sub}
        action={done ? <Button size="sm" variant="tonal" icon={<RefreshCw />} onClick={again}>Run again</Button> : undefined}
      >
        {(phase === "checking" || (phase === "none" && unsure)) && <div className={s.top} aria-hidden="true"><div><Skeleton height={32} width={250} /><Skeleton lines={3} style={{ marginTop: 18, maxWidth: 560 }} /></div></div>}

        {phase === "none" && !unsure && (
          <div>
            <div className={s.offer}>
              <div className={s.offerText}>
                <h3>What does the evidence say about {name}?</h3>
                <p>Bacon looks at it eight ways, then gives you a verdict: buy, hold or sell, and what would prove it wrong. Takes about a minute.</p>
                {allowance?.out && <p>You’ve used all {allowance.limit} this month. A recent one from another member may still open free. <button type="button" className={s.linkish} onClick={runNow}>Check for one</button></p>}
              </div>
              <div className={s.offerDo}>
                {allowance?.out
                  ? <Button variant="primary" onClick={allowance.upgrade}>Upgrade for more</Button>
                  : <Button variant="yolk" onClick={runNow}>Get the report</Button>}
                {allowance && !allowance.out && <span>{allowance.left} left this month</span>}
              </div>
            </div>
            {older && (
              <button type="button" className={s.older} onClick={() => void openRun(older.id)}>
                <span>Your last one, {shortDate(older.created_at)}: <strong>{verdictWord(older)}</strong></span>
                <span>Open it, free</span>
              </button>
            )}
          </div>
        )}

        {phase === "error" && error && (
          error.isUpgrade ? (
            <Callout tone="neutral" icon={<CircleAlert />}>
              <strong>{error.message}</strong> Opening ones you’ve already run stays free.
              <div className={s.after}><Button size="sm" variant="primary" onClick={() => openPaywall(error.body as unknown as PaywallRequest)}>See plans</Button></div>
            </Callout>
          ) : (
            <Callout tone="neg" icon={error.code === "offline" ? <WifiOff /> : <CircleAlert />}>
              {state.failed === "run" ? <strong>{error.message}</strong> : <><strong>Couldn’t load the analysis.</strong> {error.message}</>}
              {state.failed === "run" && briefing ? " What arrived before it stopped is below." : ""}
              <div className={s.after}><Button size="sm" icon={<RefreshCw />} onClick={retry}>Try again</Button></div>
            </Callout>
          )
        )}

        {showReport && (
          <>
            <Verdict briefing={briefing} meta={meta} series={series} progress={progress} streaming={streaming} epoch={epoch} />
            <Gaps meta={meta} name={name} />
            <Reads briefing={briefing} progress={progress} streaming={streaming} />
            <FigureCheck briefing={briefing} done={done} />
          </>
        )}
        {done && !usable && body.trim() && <RawFallback text={body} />}
      </Section>

      {showReport && phase !== "error" && (
        <DeepTools
          open={tool} can={(t) => app.can(t.feature)} ready={done && usable} extras={extras} tools={tools}
          planName={app.me ? PLANS[app.me.plan.plan].name : undefined} left={app.remaining("deep")}
          onToggle={toggleTool}
          onRun={(k) => { if (meta) void runTool(k, meta, toolAsset).then(() => void refreshMe()); }}
          onName={(sym) => app.openName(sym)}
        />
      )}
    </>
  );
}
