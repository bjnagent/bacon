"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, ChevronDown, CircleAlert, MessageCircle, NotebookPen, Plus, RefreshCw, Trash2, WifiOff } from "lucide-react";
import { Button, Callout, Chip, EmptyState, Sheet, toast } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { useMedia } from "@/components/analyze/useMedia";
import { apiFetch, ApiError, useApi } from "@/lib/client/api";
import { refreshSeries, useMarket, useSeries } from "@/lib/client/market";
import { invalidate } from "@/lib/clientCache";
import type { DailyBriefResponse } from "@/lib/marketTypes";
import type { ScoutPickRow, ThemeRow, WatchRow } from "@/lib/types";
import AddNameSheet, { useWatchlistCap } from "./AddNameSheet";
import { NamesList, TableSkeleton, WIDE } from "./NamesList";
import NotesSheet from "./NotesSheet";
import OutOfRefreshes from "./OutOfRefreshes";
import type { MenuItem } from "./RowMenu";
import ThemesSection, { type SettingsData } from "./ThemesSection";
import WorthALook from "./WorthALook";
import { useEvent } from "./useEvent";
import {
  checkAllPlan, classFilters, leanWord, nameOf, nightlyLine, oneRefreshHint, plural, POPULAR, priceKey, readSort, sameThing, sortRows, SORTS, writeSort,
  type NameRow, type SortKey,
} from "./logic";
import s from "./Watchlist.module.css";

type Editable = Pick<WatchRow, "thesis" | "conviction" | "note">;

// The member's own words that haven't been saved, by row. In sessionStorage too,
// so they are still here after a reload or a trip to the sign-in page.
type Unsaved = Record<string, Partial<Editable>>;
const UNSAVED_KEY = "bacon-unsaved-notes";
const readUnsaved = (): Unsaved => {
  try { return JSON.parse(sessionStorage.getItem(UNSAVED_KEY) ?? "{}") as Unsaved; } catch { return {}; }
};

/** The order of the list. A native select, so it is the platform's own picker on a phone. */
function SortPicker({ value, onChange }: { value: SortKey; onChange: (v: SortKey) => void }) {
  return (
    <label className={s.sort}>
      <span className="sr-only">Sort by</span>
      <span className={s.sortText} aria-hidden="true">{SORTS.find((o) => o.value === value)?.label}<ChevronDown /></span>
      <select value={value} onChange={(e) => onChange(e.target.value as SortKey)}>
        {SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

/**
 * The names half of the Watchlist tab. Membership comes from the shell
 * (app.watchlist, shared with every "Track" button in the app); this pane
 * layers local edits on top until the next refetch confirms them.
 */
export default function NamesPane({ active, addOpen, onAdd, onAddClose, onChecked, refreshNonce }: {
  active: boolean;
  addOpen: boolean;
  onAdd: () => void;
  onAddClose: () => void;
  /** A name's news was just checked (ISO time), so the page can say so. */
  onChecked: (at: string) => void;
  refreshNonce: number;
}) {
  const app = useApp();
  const cap = useWatchlistCap();
  const wide = useMedia(WIDE);

  // Field-level edits (thesis, conviction, note, a fresh update) since the
  // shell last fetched the list. Cleared after a refetch, which then carries them.
  const [patches, setPatches] = useState<Record<string, Partial<WatchRow>>>(readUnsaved);
  // Which of those are the member's own words and haven't reached the server.
  // They stay on screen and go with the next save of that row.
  const [unsaved, setUnsaved] = useState<Record<string, (keyof Editable)[]>>(() =>
    Object.fromEntries(Object.entries(readUnsaved()).map(([id, p]) => [id, Object.keys(p) as (keyof Editable)[]])));
  const waiting: Unsaved = useMemo(() => Object.fromEntries(
    Object.entries(unsaved).filter(([, f]) => f.length).map(([id, f]) => [id, Object.fromEntries(f.map((k) => [k, patches[id]?.[k]]))]),
  ), [unsaved, patches]);
  useEffect(() => {
    try { sessionStorage.setItem(UNSAVED_KEY, JSON.stringify(waiting)); } catch { /* storage blocked: they last as long as the page */ }
  }, [waiting]);
  const [checking, setChecking] = useState<Record<string, boolean>>({});
  const [notesId, setNotesId] = useState<string | null>(null);

  const rows: NameRow[] = useMemo(
    () => app.watchlist.map((w) => ({ ...(w as NameRow), ...patches[w.id] })),
    [app.watchlist, patches],
  );
  const notes = notesId ? rows.find((r) => r.id === notesId) ?? null : null;

  // ---- prices, and which names this morning's brief is about --------------------
  const keys = useMemo(() => app.watchlist.map((w) => priceKey(w.symbol, w.asset_class)), [app.watchlist]);
  const prices = useSeries(keys);
  useEffect(() => { if (active) refreshSeries(keys); }, [active, keys]);
  const priceOf = useCallback((r: NameRow) => prices.get(priceKey(r.symbol, r.asset_class)), [prices]);
  const clock = useMarket().data?.clock ?? null;
  const brief = useApi<DailyBriefResponse>("/api/brief", 5 * 60_000).data?.brief;
  // Compared by instrument, not spelling: the brief files copper as HG=F, a member may track HG.
  const briefKeys = useMemo(() => new Set((brief?.items ?? []).map((o) => sameThing(o.symbol ?? o.ticker, o.cls))), [brief]);
  const inBrief = useCallback((r: NameRow) => briefKeys.has(sameThing(r.symbol, r.asset_class)), [briefKeys]);

  // ---- order and filter -----------------------------------------------------------
  // The list only renders once the names have loaded in the browser, so reading
  // storage here can't disagree with the server's markup.
  const [sort, setSort] = useState<SortKey>(readSort);
  const pickSort = (v: SortKey) => { setSort(v); writeSort(v); };
  const [picked, setPicked] = useState<string | null>(null);
  const filters = useMemo(() => classFilters(rows), [rows]);
  const cls = filters.some((f) => f.value === picked) ? picked : null;
  const shown = useMemo(
    () => sortRows(cls ? rows.filter((r) => r.asset_class === cls) : rows, sort, (r) => priceOf(r)?.changePct),
    [rows, cls, sort, priceOf],
  );

  // Sorted by today's move, the list would reshuffle under a thumb the moment the
  // prices land. Worth a short wait, not a long one.
  const [patient, setPatient] = useState(true);
  useEffect(() => { const t = setTimeout(() => setPatient(false), 1500); return () => clearTimeout(t); }, []);
  const settling = patient && sort === "move" && prices.loading && !rows.some(priceOf);

  const themesApi = useApi<{ themes?: ThemeRow[] }>("/api/themes", 60_000);
  const settingsApi = useApi<SettingsData>("/api/settings", 60_000);
  const picksApi = useApi<{ picks?: ScoutPickRow[] }>("/api/scout", 60_000);

  // Quiet refresh when the tab comes back after a while (the screen bumps the
  // nonce). Nothing flashes: lists keep their data until the new copy lands.
  const firstNonce = useRef(refreshNonce);
  const { refreshWatchlist } = app;
  const { refresh: refreshPicks } = picksApi;
  const dropSavedPatches = useEvent(() => setPatches(waiting));
  useEffect(() => {
    if (refreshNonce === firstNonce.current) return;
    void (async () => {
      await refreshWatchlist();
      dropSavedPatches();
    })();
    void refreshPicks();
  }, [refreshNonce, refreshWatchlist, refreshPicks, dropSavedPatches]);

  const patchRow = useCallback((id: string, p: Partial<WatchRow>) => {
    setPatches((all) => ({ ...all, [id]: { ...all[id], ...p } }));
  }, []);

  // useEvent: "Try again" runs seconds later, and must send what the row says then.
  const saveAgain = useRef<(id: string, what: string) => void>(() => {});
  const save = useEvent(async (id: string, p: Partial<Editable>, what: string): Promise<void> => {
    const body: Partial<Editable> = { ...waiting[id], ...p };
    const fields = Object.keys(body) as (keyof Editable)[];
    if (!fields.length || !rows.some((r) => r.id === id)) return; // an earlier try took it, or unfollowed
    patchRow(id, p);
    try {
      await apiFetch(`/api/watchlist/${id}`, { method: "PATCH", body });
      setUnsaved((all) => ({ ...all, [id]: (all[id] ?? []).filter((k) => !fields.includes(k)) }));
      invalidate("/api/watchlist");
      toast(what);
    } catch {
      setUnsaved((all) => ({ ...all, [id]: [...new Set([...(all[id] ?? []), ...fields])] }));
      toast.error("That didn’t save. What you wrote is still here.", { label: "Try again", run: () => saveAgain.current(id, what) });
    }
  });
  useEffect(() => { saveAgain.current = (id, what) => void save(id, {}, what); }, [save]);
  // Left over from before a reload or a sign-in: send them as soon as the list is back.
  const sendLeftovers = useEvent(() => Object.keys(waiting).forEach((id) => void save(id, {}, "Notes saved")));
  useEffect(() => { if (app.watchlistLoaded) sendLeftovers(); }, [app.watchlistLoaded, sendLeftovers]);

  // ---- checking the news: one name, or all of them -----------------------------------
  type Outcome = "ok" | "fail" | "upgrade";
  const check = useCallback(async (row: NameRow, quiet = false): Promise<Outcome> => {
    if (checking[row.id]) return "fail";
    setChecking((m) => ({ ...m, [row.id]: true }));
    try {
      const d = await apiFetch<{ update?: { update: string; watch: string; lean: string | null; leanReason: string; last_scan_at: string } }>(
        "/api/track-update", { body: { id: row.id, symbol: row.symbol, assetClass: row.asset_class } },
      );
      if (!d.update) return "fail";
      patchRow(row.id, {
        update_text: d.update.update, watch_text: d.update.watch, lean: d.update.lean,
        lean_reason: d.update.leanReason, status: "ok", last_scan_at: d.update.last_scan_at,
      });
      onChecked(d.update.last_scan_at);
      invalidate("/api/watchlist");
      if (!quiet) toast(`Checked the news on ${nameOf(row)}`);
      return "ok";
    } catch (err) {
      if (err instanceof ApiError && err.isUpgrade) return "upgrade"; // the paywall is already up
      if (err instanceof ApiError && err.status >= 500) patchRow(row.id, { status: "error" });
      if (!quiet) toast.error(err instanceof Error ? err.message : `Couldn’t check the news on ${nameOf(row)}. Try again.`);
      return "fail";
    } finally {
      setChecking((m) => { const n = { ...m }; delete n[row.id]; return n; });
      if (!quiet) void app.refreshMe(); // the "refreshes left" count moved (or was refunded)
    }
  }, [checking, patchRow, onChecked, app]);

  const left = app.remaining("update");
  const all = checkAllPlan(rows, left);
  const [confirmAll, setConfirmAll] = useState(false);
  const closeConfirm = useEvent(() => setConfirmAll(false));
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);

  const checkAll = async () => {
    setConfirmAll(false);
    const { targets } = all;
    let ok = 0, failed = 0;
    setBulk({ done: 0, total: targets.length });
    // Two at a time: quick enough, and gentle on the provider and the daily cap.
    for (let i = 0; i < targets.length; i += 2) {
      const res = await Promise.all(targets.slice(i, i + 2).map((r) => check(r, true)));
      ok += res.filter((x) => x === "ok").length;
      failed += res.filter((x) => x === "fail").length;
      setBulk({ done: Math.min(i + 2, targets.length), total: targets.length });
      if (res.includes("upgrade")) break;
    }
    setBulk(null);
    void app.refreshMe();
    if (ok) toast(`Checked the news on ${plural(ok, "name")}${failed ? `. ${failed} didn’t work and cost nothing.` : ""}`);
    else if (failed) toast.error("Couldn’t check the news just now. Try again in a minute.");
  };

  const checkAllButton = left === 0 && !bulk ? <OutOfRefreshes /> : (
    <Button size="sm" variant="tonal" className={s.checkAll} icon={<RefreshCw />} loading={!!bulk} disabled={!all.targets.length} onClick={() => setConfirmAll(true)}>
      {bulk ? `Checking ${Math.min(bulk.done + 1, bulk.total)} of ${bulk.total}` : all.label}
    </Button>
  );

  // ---- removing, with undo ---------------------------------------------------------------
  // Undo re-tracks, then restores what the member had written once the new row
  // (with its new id) arrives from the server.
  const restoring = useRef<{ symbol: string; fields: Partial<Editable> } | null>(null);
  useEffect(() => {
    const r = restoring.current;
    if (!r) return;
    const item = app.watchlist.find((w) => w.symbol === r.symbol && !w.id.startsWith("tmp-"));
    if (!item) return;
    restoring.current = null;
    if (Object.keys(r.fields).length) {
      void apiFetch(`/api/watchlist/${item.id}`, { method: "PATCH", body: r.fields })
        .then(() => { patchRow(item.id, r.fields); invalidate("/api/watchlist"); })
        .catch(() => {});
    }
  }, [app.watchlist, patchRow]);

  // The Undo action runs seconds later, after the shell's watchlist (and with
  // it trackSymbol, which skips names it believes are already tracked) has
  // moved on, so it must call the CURRENT shell API, not the one captured when
  // the toast was raised.
  const appRef = useRef(app);
  useEffect(() => { appRef.current = app; }, [app]);

  const remove = useCallback(async (row: NameRow) => {
    if (!(await app.untrackSymbol(row.symbol))) return;
    const fields: Partial<Editable> = {};
    if (row.thesis) fields.thesis = row.thesis;
    if (row.note) fields.note = row.note;
    if (row.conviction) fields.conviction = row.conviction;
    toast(`Stopped following ${nameOf(row)}`, {
      action: {
        label: "Undo",
        run: () => {
          restoring.current = { symbol: row.symbol, fields };
          void appRef.current.trackSymbol(row.symbol, row.asset_class);
        },
      },
    });
  }, [app]);

  const ask = (row: NameRow) => app.openChat({
    kind: "tracked", asset: row.symbol, cls: row.asset_class, thesis: row.thesis || undefined, update: row.update_text || undefined,
    title: nameOf(row), sub: "On your watchlist",
    notes: [row.lean_reason && `Latest read: ${leanWord(row.lean) ?? "none"}. ${row.lean_reason}`, row.watch_text && `What to watch: ${row.watch_text}`].filter(Boolean).join("\n") || undefined,
  });

  const menu = (row: NameRow): MenuItem[] => [
    { id: "notes", label: "Your notes", hint: "And Bacon’s last read", icon: <NotebookPen />, run: () => setNotesId(row.id) },
    { id: "check", label: "Check the news now", hint: oneRefreshHint(left), icon: <RefreshCw />, disabled: !!checking[row.id], run: () => void check(row) },
    { id: "ask", label: `Ask Bacon about ${nameOf(row)}`, icon: <MessageCircle />, run: () => ask(row) },
    { id: "remove", label: "Stop following", icon: <Trash2 />, run: () => void remove(row) },
  ];

  // ---- what the member sees ------------------------------------------------------------------
  const sweep = settingsApi.data?.settings?.scout_interval_minutes;
  const nightlyOn = settingsApi.data ? (sweep ?? 0) > 0 : null;
  const included = app.can("personal_brief");
  const nightly = nightlyLine(rows.length, included, nightlyOn);
  const failed = app.watchlistError && rows.length === 0;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;

  const list = !app.watchlistLoaded || settling ? (
    <div>
      <div className={`hscroll ${s.filters}`} aria-hidden="true">{[64, 88, 72].map((w) => <span key={w} className={`ui-skel ${s.chipGhost}`} style={{ width: w }} />)}</div>
      <TableSkeleton />
    </div>
  ) : failed ? (
    <Callout tone={offline ? "neutral" : "neg"} icon={offline ? <WifiOff /> : <CircleAlert />}>
      <strong>{offline ? "You’re offline." : "Couldn’t load your watchlist."}</strong> {offline ? "Your names will be here when you’re back." : "Your names are safe. Try again in a moment."}
      <div className={s.calloutActions}><Button size="sm" onClick={() => void app.refreshWatchlist()}>Try again</Button></div>
    </Callout>
  ) : !rows.length ? (
    <EmptyState
      icon={<Bookmark />}
      title="Who do you want to follow?"
      body="Pick a few. You’ll see their price here and hear about them when something changes."
      actions={<>
        {POPULAR.map((p) => <Chip key={p.symbol} icon={<Plus aria-hidden="true" />} onClick={() => void app.trackSymbol(p.symbol, p.cls)}>{p.name}</Chip>)}
        <Chip onClick={onAdd}>Something else</Chip>
      </>}
    />
  ) : (
    <div>
      {filters.length > 0 && (
        <div className={`hscroll ${s.filters}`} role="group" aria-label="Show">
          <Chip pressed={!cls} onClick={() => setPicked(null)}>All {rows.length}</Chip>
          {filters.map((f) => <Chip key={f.value} pressed={cls === f.value} onClick={() => setPicked(f.value)}>{f.label} {f.count}</Chip>)}
        </div>
      )}
      <NamesList
        rows={shown} get={priceOf} loading={prices.loading} clock={clock} checking={checking} inBrief={inBrief}
        tonight={included && nightlyOn === true} menu={menu} onOpen={(r) => app.openName(r.symbol, r.asset_class)}
      />
      <div className={s.listFoot}>
        {!wide && checkAllButton}
        <p>
          {nightly}{cap.max != null && ` You’re following ${cap.used} of ${cap.max}.`}
        </p>
      </div>
    </div>
  );

  return (
    <>
      <div className={s.tools}>
        {rows.length > 1 && <SortPicker value={sort} onChange={pickSort} />}
        {wide && rows.length > 0 && checkAllButton}
      </div>
      <div className={s.body}>
        {list}
        {/* Waits for the names above it, which would push it down the page. */}
        {app.watchlistLoaded && !settling && <div className={s.lower}>
          <WorthALook picksApi={picksApi} nightlyOn={nightlyOn} themes={(themesApi.data?.themes ?? []).map((t) => t.label)} />
          <ThemesSection themesApi={themesApi} settingsApi={settingsApi} />
        </div>}
      </div>

      {notes && (
        <NotesSheet
          key={notes.id} row={notes} checking={!!checking[notes.id]}
          onClose={() => setNotesId(null)} onCheck={() => void check(notes)}
          unsaved={!!unsaved[notes.id]?.length} onSave={(p, what) => void save(notes.id, p, what)} onOpen={() => app.openName(notes.symbol, notes.asset_class)}
        />
      )}
      <AddNameSheet open={addOpen} onClose={onAddClose} />
      <Sheet
        open={confirmAll} onClose={closeConfirm} title="Check the news now?"
        footer={
          <div className={s.pair}>
            <Button onClick={closeConfirm}>Not now</Button>
            <Button variant="primary" onClick={() => void checkAll()}>Check {plural(all.targets.length, "name")}</Button>
          </div>
        }
      >
        <p className={s.confirmText}>
          {left == null
            ? `Bacon will look for news on ${plural(all.targets.length, "name")}.`
            : all.targets.length < rows.length
              ? `You have ${plural(left, "refresh", "refreshes")} left this month and each name uses one, so this checks the ${plural(all.targets.length, "name")} looked at longest ago.`
              : `Each name uses one refresh, so this takes ${all.targets.length} of the ${left} you have left this month.`}
          {" "}{nightly}
        </p>
      </Sheet>
    </>
  );
}
