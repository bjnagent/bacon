"use client";

import { useState } from "react";
import { Segmented, Button } from "@/components/ui";
import { CallTable } from "./CallTable";
import { FILTERS, filterCalls, type CallFilter, type RecordCall, type ScoredCall } from "./recordModel";
import s from "./Record.module.css";

// The account's calls, newest first, with a filter for reading. The filter only
// changes what this list shows: the score and the pictures above are always
// built from every settled call, so choosing "Right" can't flatter anything.

const PAGE = 10;

const EMPTY: Record<CallFilter, string> = {
  all: "No calls yet.",
  open: "Nothing is open. Every call on record has settled.",
  right: "No settled call has gone the right way yet.",
  wrong: "No settled call has gone the wrong way yet.",
};

const callId = (c: RecordCall) => c.id;

export function CallList({ calls, today, onOpen }: {
  calls: ScoredCall<RecordCall>[];
  today: string;
  onOpen: (id: string) => void;
}) {
  const [filter, setFilter] = useState<CallFilter>("all");
  const [limit, setLimit] = useState(PAGE);
  const shown = filterCalls(calls, filter);
  const visible = shown.slice(0, limit);
  const label = FILTERS.find((f) => f.value === filter)!.label;

  return (
    <div className={s.calls}>
      <div className={s.filters}>
        <Segmented
          label="Which calls to list" value={filter} onChange={(v) => { setFilter(v); setLimit(PAGE); }}
          options={FILTERS.map((f) => ({ value: f.value, label: <>{f.label} <span className={s.tally}>{filterCalls(calls, f.value).length}</span></> }))}
        />
      </div>
      {visible.length
        ? <CallTable rows={visible} keyOf={callId} today={today} onOpen={onOpen} label={filter === "all" ? "Every call, newest first" : `${label} calls, newest first`} />
        : <p className={s.emptyList}>{EMPTY[filter]}</p>}
      {shown.length > visible.length && (
        <Button variant="tonal" onClick={() => setLimit((n) => n + PAGE)}>Show {Math.min(PAGE, shown.length - visible.length)} more</Button>
      )}
      <p className="sr-only" aria-live="polite">{`${shown.length} of ${calls.length} calls listed`}</p>
    </div>
  );
}
