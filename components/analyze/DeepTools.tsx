"use client";

import { CircleAlert, ChevronDown, Lock, RefreshCw, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Callout, Section, Skeleton } from "@/components/ui";
import { PERSONAS } from "@/lib/lenses";
import { PLANS, cheapestPlanWith } from "@/lib/plans";
import { openPaywall } from "@/lib/client/paywall";
import type { ExtraKey, ToolExtras, ToolResult } from "@/lib/analysisStore";
import type { ToolStatus } from "./useAnalysis";
import { TOOLS, listPoints, splitLead, tickerIn, undash, type ToolInfo } from "./model";
import s from "./DeepTools.module.css";

type OpenName = (symbol: string) => void;

function Points({ title, text, numbered, onName }: { title: string; text?: string; numbered?: boolean; onName?: OpenName }) {
  const pts = listPoints(text);
  const Tag = numbered ? "ol" : "ul";
  return (
    <div>
      <h4 className={s.sub}>{title}</h4>
      <Tag className={`${s.points} ${numbered ? s.numbered : ""}`}>
        {pts.length ? pts.map((p, i) => {
          const { lead, rest } = splitLead(p);
          const sym = onName && lead ? tickerIn(lead) : null;
          return (
            <li key={i}>
              <span>
                {lead ? <>{sym ? <button type="button" onClick={() => onName!(sym)}>{lead}</button> : <strong>{lead}</strong>}: {undash(rest)}</> : undash(rest)}
              </span>
            </li>
          );
        }) : <li>Nothing came back for this part.</li>}
      </Tag>
    </div>
  );
}

const Prose = ({ title, text }: { title: string; text?: string }) => (text ? <div><h4 className={s.sub} style={{ borderBottom: 0, paddingBottom: 3 }}>{title}</h4><p className={s.prose}>{undash(text)}</p></div> : null);

const VIEWS: Record<ExtraKey, (p: { r: ToolResult; onName: OpenName }) => ReactNode> = {
  debate: ({ r }) => (
    <>
      {r.SYNTHESIS && <p className={s.lead}>{undash(r.SYNTHESIS)}</p>}
      <div className={s.cols}>
        <Points title="The case for" text={r.BULL} />
        <Points title="The case against" text={r.BEAR} />
      </div>
    </>
  ),
  personas: ({ r }) => (
    <div className={s.takes}>
      {PERSONAS.map((p) => (
        <div key={p.key}>
          <h4 className={s.who}>{p.name}<span className={s.style}>{undash(p.lens)}</span></h4>
          <p className={s.prose}>{r[p.key] ? undash(r[p.key]) : "No take came back for this style."}</p>
        </div>
      ))}
    </div>
  ),
  redteam: ({ r }) => (
    <>
      {r.VERDICT && <p className={s.lead}>{undash(r.VERDICT)}</p>}
      <Points title="Ten ways this loses money" text={r.RISKS} numbered />
      <Prose title="Which are actually likely" text={r.ODDS} />
    </>
  ),
  chain: ({ r, onName }) => (
    <>
      {r.MAP && <p className={s.lead}>{undash(r.MAP)}</p>}
      <div className={s.cols}>
        <Points title="Less obvious winners" text={r.WINNERS} onName={onName} />
        <Points title="Who gets hurt" text={r.LOSERS} onName={onName} />
      </div>
      {r.TOPPICKS && <Points title="Worth a look now" text={r.TOPPICKS} onName={onName} />}
    </>
  ),
};

export interface ToolRowProps {
  tool: ToolInfo;
  open: boolean;
  /** The plan includes this tool. */
  allowed: boolean;
  /** The eight reads have finished (tools attach to a complete analysis). */
  ready: boolean;
  result?: ToolResult;
  status: ToolStatus;
  planName?: string;
  onToggle: () => void;
  onRun: () => void;
  onName: OpenName;
}

/** One question to push on. Opening the row asks it; the answer stays with the analysis. */
export function ToolRow({ tool, open, allowed, ready, result, status, planName, onToggle, onRun, onName }: ToolRowProps) {
  const suggested = cheapestPlanWith(tool.feature);
  const View = VIEWS[tool.key];
  const panel = `tool-${tool.key}`;

  const state: { text: string; quiet?: boolean; icon?: ReactNode } = result ? { text: open ? "Close" : "Read", icon: <ChevronDown aria-hidden="true" style={open ? { transform: "rotate(180deg)" } : undefined} /> }
    : !allowed ? { text: `On ${PLANS[suggested].name}`, quiet: true, icon: <Lock aria-hidden="true" /> }
      : status.loading ? { text: "Working", quiet: true, icon: <span className="ui-spinner" aria-hidden="true" /> }
        : !ready ? { text: "After the reads", quiet: true }
          : { text: "Run" };

  let body: ReactNode = null;
  if (result) {
    body = <><View r={result} onName={onName} /><p className={s.note}>{tool.note}</p></>;
  } else if (!allowed) {
    body = (
      <div className={s.do}>
        <span>{tool.label} comes with {PLANS[suggested].name}.{planName ? ` You’re on ${planName}.` : ""}</span>
        <Button size="sm" variant="primary" onClick={() => openPaywall({ reason: "feature", feature: tool.feature, suggested })}>See {PLANS[suggested].name}</Button>
      </div>
    );
  } else if (!ready) {
    body = <p className={s.do}>This starts by itself once the eight reads are in.</p>;
  } else if (status.error) {
    const e = status.error;
    body = e.isUpgrade ? (
      <div className={s.do}>
        <span>{e.message}</span>
        <Button size="sm" variant="primary" onClick={() => openPaywall(e.body as unknown as Parameters<typeof openPaywall>[0])}>See plans</Button>
      </div>
    ) : (
      <Callout tone="neg" icon={e.code === "offline" ? <WifiOff /> : <CircleAlert />}>
        <strong>{e.message}</strong>
        <div style={{ marginTop: 10 }}><Button size="sm" icon={<RefreshCw />} onClick={onRun}>Try again</Button></div>
      </Callout>
    );
  } else if (status.loading) {
    body = <div className={s.busy} role="status"><span>{tool.working}. Usually 20 to 40 seconds.</span><Skeleton lines={4} /></div>;
  } else {
    // The page starts it when the row opens; this is the way back if that was cut short.
    body = <div className={s.do}><Button size="sm" variant="primary" onClick={onRun}>Run {tool.label.toLowerCase()}</Button></div>;
  }

  return (
    <div className={s.item}>
      <button type="button" className={s.row} aria-expanded={open} aria-controls={open ? panel : undefined} onClick={onToggle}>
        <span>
          <span className={s.asks}>{tool.asks}</span>
          <span className={s.what}>{tool.label}</span>
        </span>
        <span className={s.state} data-quiet={state.quiet || undefined}>{state.icon}{state.text}</span>
      </button>
      {open && <div id={panel} className={s.panel} aria-live="polite" aria-busy={status.loading || undefined}>{body}</div>}
    </div>
  );
}

/** Four harder questions to ask of a finished analysis. */
export default function DeepTools({ open, can, ready, extras, tools, planName, left, onToggle, onRun, onName }: {
  open: ExtraKey | null;
  can: (t: ToolInfo) => boolean;
  ready: boolean;
  extras: ToolExtras;
  tools: Record<ExtraKey, ToolStatus>;
  planName?: string;
  /** Runs left this month, when metered. */
  left: number | null;
  onToggle: (key: ExtraKey) => void;
  onRun: (key: ExtraKey) => void;
  onName: OpenName;
}) {
  const metered = left != null && TOOLS.some((t) => can(t) && !extras[t.key]);
  return (
    <Section
      title="Push on it"
      sub={metered ? (left ? `Each run uses 1 of your ${left} pressure test${left === 1 ? "" : "s"} left this month. Answers are saved here.` : "No pressure tests left this month. Saved answers stay free to open.") : "Four harder questions. Answers are saved here."}
    >
      <div style={{ borderTop: "2px solid var(--rule)" }}>
        {TOOLS.map((t) => (
          <ToolRow
            key={t.key} tool={t} open={open === t.key} allowed={can(t)} ready={ready} result={extras[t.key]} status={tools[t.key]} planName={planName}
            onToggle={() => onToggle(t.key)} onRun={() => onRun(t.key)} onName={onName}
          />
        ))}
      </div>
    </Section>
  );
}
