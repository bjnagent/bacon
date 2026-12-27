"use client";

import { asOfLabel, AssetTile, Move, PriceText } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { useMedia } from "@/components/analyze/useMedia";
import { haptic } from "@/lib/native";
import type { MarketClock, PriceSeries } from "@/lib/marketTypes";
import RowMenu, { type MenuItem } from "./RowMenu";
import { isPending, lastMove, leanWord, nameOf, NIGHTLY_CHECKS, secondLabel, type NameRow } from "./logic";
import t from "./Table.module.css";

/** Wide enough for every column; matches Table.module.css. */
export const WIDE = "(min-width: 1080px)";
/** About three months of sessions. */
export const THREE_MONTHS = 64;

/** Bacon's read in one line: the stance as a word, then the latest news, or why there isn't any. */
function Read({ row, checking }: { row: NameRow; checking: boolean }) {
  if (checking) return <span className={`${t.text} ${t.quiet}`} role="status">Checking the news</span>;
  const lean = leanWord(row.lean);
  if (row.update_text || lean) {
    return (
      <>
        {lean && <span className={t.lean}>{lean}</span>}
        {row.update_text && <span className={t.text}>{row.update_text}</span>}
      </>
    );
  }
  const why = isPending(row) ? "Adding" : row.status === "error" ? "The last check failed" : null;
  return why && <span className={`${t.text} ${t.quiet}`}>{why}</span>;
}

/** Why some names have no news under them yet: said once above the list, not under every name. */
function unreadLine(rows: NameRow[], tonight: boolean): string | null {
  const waiting = rows.filter((r) => !isPending(r) && r.status !== "error" && !r.update_text && !leanWord(r.lean)).length;
  if (!waiting) return null;
  if (!tonight) return `Bacon hasn’t checked the news on ${waiting === rows.length ? "these" : "some of these"} yet.`;
  // No hour is named: the run is an evening one in Singapore and a morning one in New York.
  return waiting > NIGHTLY_CHECKS ? `Bacon checks ${NIGHTLY_CHECKS} names a day, so new ones can take a few days.` : "Bacon will check the news on new names within a day.";
}

/**
 * The names you follow: what each is, where it has been, where it is, and what
 * Bacon makes of the news. The whole row opens the name; the rest of what you
 * can do to it lives behind the button at the end.
 */
export function NamesList({ rows, get, loading, clock, checking, inBrief, tonight, menu, onOpen }: {
  rows: NameRow[];
  get: (row: NameRow) => PriceSeries | null;
  /** Prices are still on their way: no price yet is not the same as "No price". */
  loading: boolean;
  clock: MarketClock | null;
  /** Ids whose news is being checked right now. */
  checking: Record<string, boolean>;
  /** Is it one of the ideas in the brief on Today? */
  inBrief: (row: NameRow) => boolean;
  /** The nightly run will cover new names. */
  tonight: boolean;
  menu: (row: NameRow) => MenuItem[];
  onOpen: (row: NameRow) => void;
}) {
  const wide = useMedia(WIDE);
  const unread = unreadLine(rows, tonight);
  return (
    <>
      {unread && <p className={t.unread}>{unread}</p>}
      <div className={t.table} role="table" aria-label="Names you follow">
        <div className="sr-only" role="row">
          <span role="columnheader">Logo</span>
          <span role="columnheader">Name</span>
          <span role="columnheader">3 months</span>
          <span role="columnheader">Price</span>
          <span role="columnheader">Last session</span>
          <span role="columnheader">Bacon’s read</span>
          <span role="columnheader"><span className="sr-only">More</span></span>
        </div>
        {rows.map((row) => {
          const series = get(row);
          const name = nameOf(row);
          const label = secondLabel(row.symbol, row.asset_class, series, row.name);
          // The page says once which close these are from; a price from any other day says so itself.
          const when = series && (series.live || (clock && series.asOf.slice(0, 10) !== clock.lastSession)) ? asOfLabel(series, clock) : null;
          const move = series ? lastMove(series) : null;
          return (
            <div key={row.id} className={t.row} role="row">
              <div className={t.tile} role="cell"><AssetTile symbol={row.symbol} cls={row.asset_class} name={name} size={46} /></div>
              <div className={t.name} role="cell">
                <button
                  type="button" className={t.sym} disabled={isPending(row)}
                  aria-label={`Open ${name}`} onClick={() => { haptic("light"); onOpen(row); }}
                >
                  {name}
                </button>
                <span className={t.label}>
                  {[label, !wide && when].filter(Boolean).join(" · ")}
                  {inBrief(row) && <span className={t.mark}>In the latest brief</span>}
                </span>
              </div>
              <div className={t.spark} role="cell">
                {series && <Sparkline points={series.points} days={THREE_MONTHS} width={wide ? 116 : 58} height={wide ? 40 : 30} />}
              </div>
              <div className={t.price} role="cell">
                {series
                  ? <><PriceText series={series} />{wide && when && <span className={t.when}>{when}</span>}</>
                  : loading ? <span className={`ui-skel ${t.skel}`} style={{ width: 64 }} aria-hidden="true" /> : <span className={t.quiet}>No price</span>}
              </div>
              <div className={t.move} role="cell">
                {move ? <Move value={move.value} unit={move.unit} /> : loading ? <span className={`ui-skel ${t.skel}`} style={{ width: 44 }} aria-hidden="true" /> : null}
              </div>
              <div className={t.read} role="cell"><Read row={row} checking={!!checking[row.id]} /></div>
              <div className={t.menu} role="cell"><RowMenu label={`More for ${name}`} items={menu(row)} disabled={isPending(row)} /></div>
            </div>
          );
        })}
      </div>
    </>
  );
}

/** Placeholder rows in the table's own layout, so nothing jumps when the names land. */
export function TableSkeleton({ rows = 5, menu = true }: { rows?: number; menu?: boolean }) {
  const bar = (width: number | string) => <span className={`ui-skel ${t.skel}`} style={{ width }} />;
  return (
    <div className={t.table} data-menu={menu} aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={t.row} data-menu={menu}>
          <div className={t.tile}><span className="ui-skel" style={{ display: "block", width: 46, height: 46, borderRadius: 14 }} /></div>
          <div className={t.name}>{bar(86)}</div>
          <div className={t.spark}>{bar(64)}</div>
          <div className={t.price}>{bar(64)}</div>
          <div className={t.move}>{bar(44)}</div>
          <div className={t.read}>{bar(i % 2 ? "62%" : "78%")}</div>
          {menu && <div className={t.menu} />}
        </div>
      ))}
    </div>
  );
}
