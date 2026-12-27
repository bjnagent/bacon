"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, Callout, Chip, Sheet } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { ago } from "@/components/today/brief";
import { useNow } from "@/components/today/useNow";
import { haptic } from "@/lib/native";
import { useEvent } from "./useEvent";
import { CONVICTION_LABELS, leanWord, nameOf, oneRefreshHint, type NameRow } from "./logic";
import s from "./Watchlist.module.css";

type Editable = { thesis?: string; conviction?: number; note?: string };

/**
 * What Bacon last read about a tracked name, and what the member wrote about
 * it. Everything typed saves itself: on leaving a field, and on closing.
 */
export default function NotesSheet({ row, checking, unsaved, onClose, onCheck, onSave, onOpen }: {
  row: NameRow;
  checking: boolean;
  /** Something written here hasn't reached the server yet. */
  unsaved: boolean;
  onClose: () => void;
  onCheck: () => void;
  /** With an empty patch: send what is still unsaved. */
  onSave: (patch: Editable, what: string) => void;
  onOpen: () => void;
}) {
  const app = useApp();
  const now = useNow();
  // Drafts start from the row when the sheet opens (it mounts fresh each time).
  const [thesis, setThesis] = useState(row.thesis ?? "");
  const [note, setNote] = useState(row.note ?? "");

  const name = nameOf(row);
  const lean = leanWord(row.lean);
  const checked = ago(row.last_scan_at, now);
  const conviction = row.conviction ?? 0;

  const saveText = (field: "thesis" | "note", value: string) => {
    if (value === (row[field] ?? "")) return;
    onSave({ [field]: value }, field === "thesis" ? "Thesis saved" : "Note saved");
  };
  const setConviction = (n: number) => {
    const next = n === conviction ? 0 : n; // tapping the current one clears it
    haptic("selection");
    onSave({ conviction: next }, next ? `Conviction: ${CONVICTION_LABELS[next].toLowerCase()}` : "Conviction cleared");
  };

  // Escape, the backdrop and the close button can all dismiss the sheet without
  // a reliable blur on the field being edited, so save any changed draft first.
  const close = useEvent(() => {
    saveText("thesis", thesis);
    saveText("note", note);
    onClose();
  });

  return (
    <Sheet
      open onClose={close} title={`Notes on ${name}`} variant="side" initialFocus="sheet"
      footer={<Button variant="primary" block onClick={() => { close(); onOpen(); }}>Open {name}</Button>}
    >
      <div className={s.sheet}>
        <section aria-label="Bacon’s read">
          <p className={s.standfirst} aria-live="polite">
            {lean ? <><strong>{lean}.</strong> {row.lean_reason}</> : "Bacon hasn’t read the news on this name yet."}
          </p>
          <dl className={s.facts}>
            {row.update_text && <><dt>Latest news</dt><dd>{row.update_text}</dd></>}
            {row.watch_text && <><dt>What to watch</dt><dd>{row.watch_text}</dd></>}
            {(checked || row.status === "error") && (
              <><dt>Checked</dt><dd>{checked ?? "Never"}{row.status === "error" && ". The most recent try failed, so this is the read before it."}</dd></>
            )}
          </dl>
          <div className={s.spend}>
            <Button variant="tonal" size="sm" icon={<RefreshCw />} loading={checking} onClick={onCheck}>{checking ? "Checking" : "Check the news now"}</Button>
            <span>{oneRefreshHint(app.remaining("update"))}</span>
          </div>
        </section>

        <section className={s.fields} aria-label="Your notes">
          {unsaved && (
            <Callout tone="warn">
              Your last change isn’t saved yet.
              <div className={s.calloutActions}><Button size="sm" onClick={() => onSave({}, "Notes saved")}>Try again</Button></div>
            </Callout>
          )}
          <div className="ui-field">
            <label className="ui-label" htmlFor={`thesis-${row.id}`}>Your thesis</label>
            <textarea
              id={`thesis-${row.id}`} className="ui-textarea" rows={3} maxLength={2000}
              placeholder="Why might this work? What would prove you wrong?"
              value={thesis} onChange={(e) => setThesis(e.target.value)} onBlur={() => saveText("thesis", thesis)}
            />
          </div>
          <div className="ui-field">
            <span className="ui-label" id={`conv-${row.id}`}>How sure are you?</span>
            <div className={s.chips} role="group" aria-labelledby={`conv-${row.id}`}>
              {[1, 2, 3, 4, 5].map((n) => <Chip key={n} pressed={conviction === n} onClick={() => setConviction(n)}>{CONVICTION_LABELS[n]}</Chip>)}
            </div>
          </div>
          <div className="ui-field">
            <label className="ui-label" htmlFor={`note-${row.id}`}>Position note</label>
            <input
              id={`note-${row.id}`} className="ui-input" maxLength={500}
              placeholder="Size, entry, stop, when to look again"
              value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => saveText("note", note)}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
            />
          </div>
        </section>
      </div>
    </Sheet>
  );
}
