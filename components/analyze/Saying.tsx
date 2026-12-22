"use client";

import type { ReactNode } from "react";
import { Move, Section, Skeleton } from "@/components/ui";
import { sinceFlag, sinceLabel, standing } from "@/components/today/brief";
import { formatPrice, type Idea, type PriceSeries } from "@/lib/marketTypes";
import type { WatchRow } from "@/lib/types";
import { normStance } from "@/lib/lenses";
import { STANCE_WORD, cap, undash } from "./model";
import { shortDate } from "./name";
import s from "./Name.module.css";

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);

/** Where the idea stands, in numbers it can back up. */
function Standing({ idea, series }: { idea: Idea; series: PriceSeries | null }) {
  if (idea.status === "new") return <p className={s.stand}><strong>New in this brief.</strong></p>;
  const move = sinceFlag(idea, series);
  return (
    <p className={s.stand}>
      <strong>{standing(idea)}.</strong>{" "}
      {move && series
        ? <>Flagged {shortDate(idea.firstFlagged)} at {formatPrice(move.from, series.unit, series.decimals)}, <Move value={move.pct} /> since.</>
        : idea.firstFlagged ? <>First flagged {shortDate(idea.firstFlagged)}.</> : null}
    </p>
  );
}

type FactRow = [label: string, text: string | string[] | null | undefined];

function Facts({ rows }: { rows: FactRow[] }) {
  return (
    <dl className={s.facts}>
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <dd>{Array.isArray(v) ? <ul>{v.map((x, i) => <li key={i}>{x}</li>)}</ul> : v}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The words on the left, the facts beside them and the past calls under the
 * words. With no facts the calls sit beside the words instead. On a phone it is
 * simply words, facts, calls.
 */
function Said({ title, sub, action, rows = [], calls, children }: {
  title: string; sub?: string; action?: ReactNode; rows?: FactRow[]; calls?: ReactNode; children: ReactNode;
}) {
  // Skip what the brief left out.
  const has = rows.filter(([, v]) => v?.length);
  if (!has.length) {
    return (
      <div className={s.two} data-both={!!calls || undefined}>
        <Section title={title} sub={sub} action={action}><div className={s.say}><div>{children}</div></div></Section>
        {calls}
      </div>
    );
  }
  return (
    <Section title={title} sub={sub} action={action}>
      <div className={s.say} data-facts="">
        <div>{children}</div>
        <Facts rows={has} />
        {calls && <div className={s.under}>{calls}</div>}
      </div>
    </Section>
  );
}

/**
 * What Bacon has already written about this name: today's idea if there is one,
 * else the last check on the watchlist, else a plain "nothing yet".
 */
export default function Saying({ idea, briefDate, now, watch, series, loading, name, calls, onBrief }: {
  idea: Idea | null;
  briefDate: string | null;
  now: number;
  watch: Partial<WatchRow> | null;
  series: PriceSeries | null;
  loading: boolean;
  /** As it reads mid-sentence: "Copper", "the S&P 500". */
  name: string;
  /** The table of past calls, when there are any. */
  calls?: ReactNode;
  onBrief: () => void;
}) {
  const title = "What Bacon says";
  const read = watch?.lean ? watch : null;
  if (loading && !idea) return <Said title={title} calls={calls}><Skeleton lines={3} style={{ maxWidth: 520 }} /></Said>;
  if (idea) {
    const from = sinceLabel(briefDate ?? "", now);
    return (
      <Said
        title={title} calls={calls}
        sub={`From ${from === "the last brief" ? "the latest brief" : from}`}
        action={<button type="button" className="section-action" onClick={onBrief}>Read the brief</button>}
        rows={[
          ["Why now", list(idea.signals)],
          ["Confirms it", cap(idea.confirm ?? "")],
          ["Kills it", cap(idea.kill ?? "")],
          ["Target", cap(idea.target ?? "")],
          ["Entry", cap(idea.entry ?? "")],
          ["Stop", cap(idea.stop ?? "")],
          ["Size", cap(idea.size ?? "")],
        ]}
      >
        <Standing idea={idea} series={series} />
        <p className={s.case}>{idea.verb && <strong>{idea.verb}. </strong>}{undash(idea.thesis || idea.hook || "")}</p>
      </Said>
    );
  }
  if (read) {
    return (
      <Said
        title={title} calls={calls}
        sub={read.last_scan_at ? `Checked ${shortDate(read.last_scan_at)}, from your watchlist` : "From your watchlist"}
        rows={[["Latest news", read.update_text], ["Watch for", read.watch_text]]}
      >
        <p className={s.case}><strong>{STANCE_WORD[normStance(read.lean)]}. </strong>{undash(read.lean_reason || "")}</p>
      </Said>
    );
  }
  return (
    <Said title={title} calls={calls} sub={calls && briefDate ? `Latest brief, ${shortDate(briefDate)}` : undefined}>
      <p className={s.none}>
        {calls ? `Nothing new on ${name} in the latest brief.` : `Bacon hasn’t written about ${name} yet. The full analysis below is the quickest way to a view.`}
      </p>
    </Said>
  );
}
