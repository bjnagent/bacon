"use client";

import { toast } from "@/components/ui";
import { useApp, type AppApi, type WatchItem } from "@/components/app/AppContext";
import { apiFetch } from "@/lib/client/api";
import { sameInstrument } from "@/lib/client/tracked";
import type { WatchRow } from "@/lib/types";

/** What the member wrote about a name. Unfollowing deletes it with the row. */
export type Notes = Pick<WatchRow, "thesis" | "conviction" | "note">;

function written(row: Partial<Notes> | undefined): Partial<Notes> {
  const notes: Partial<Notes> = {};
  if (row?.thesis) notes.thesis = row.thesis;
  if (row?.conviction) notes.conviction = row.conviction;
  if (row?.note) notes.note = row.note;
  return notes;
}

/** Following again makes a new row, so the notes are saved onto that one. */
async function putBack(app: AppApi, symbol: string, cls: string | undefined, notes: Partial<Notes>) {
  try {
    const { items } = await apiFetch<{ items: WatchRow[] }>("/api/watchlist");
    const row = items.find((w) => sameInstrument(w, symbol, cls));
    if (!row) return; // unfollowed again since
    await apiFetch(`/api/watchlist/${row.id}`, { method: "PATCH", body: notes });
    void app.refreshWatchlist();
  } catch {
    toast.error("Your notes didn’t come back with it.", { label: "Try again", run: () => void putBack(app, symbol, cls, notes) });
  }
}

/**
 * Stop following a name, with an Undo that brings the notes back too. Every
 * screen that can unfollow does it through here. Nothing in it depends on the
 * caller still being on screen when Undo is pressed.
 */
export function useUnfollow() {
  const app = useApp();
  /** `row` is for a caller holding newer notes than the shared list. */
  return async (symbol: string, cls: string | undefined, name: string, row?: Partial<Notes>) => {
    const was = app.watchlist.find((w) => sameInstrument(w, symbol, cls)) as (WatchItem & Partial<Notes>) | undefined;
    const notes = written(row ?? was);
    if (!(await app.untrackSymbol(symbol, cls))) return;
    const undo = async () => {
      // As it was filed, which may not be how this screen spells it.
      const sym = was?.symbol ?? symbol, kind = was?.asset_class ?? cls;
      if (await app.trackSymbol(sym, kind) && Object.keys(notes).length) await putBack(app, sym, kind, notes);
    };
    toast(`Stopped following ${name}`, { action: { label: "Undo", run: () => void undo() } });
  };
}
