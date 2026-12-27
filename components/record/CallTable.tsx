import { AssetTile } from "@/components/ui/AssetTile";
import { Move } from "@/components/ui/Price";
import { actionLabel, fmtDay, nameOf, pricedFrom, pricedOn, resultText, type GradableCall, type ScoredCall } from "./recordModel";
import s from "./CallTable.module.css";

// The calls as a table: what was said, when, what the price did, what the
// S&P 500 did over the same days, and the result as a word. Aligned columns
// where there's room, two lines a call on a phone. Server-safe, so the public
// page renders it as plain HTML; the Record tab passes `onOpen` and each name
// becomes a button that covers its row.
//
// The roles are spelled out because the phone layout sets `display` on table
// elements, which makes browsers drop their built-in ones.

export function CallTable<T extends GradableCall>({ rows, keyOf, today, label, onOpen }: {
  rows: ScoredCall<T>[];
  keyOf: (c: T, i: number) => string;
  today: string;
  label: string;
  onOpen?: (key: string) => void;
}) {
  return (
    <table className={s.table} role="table" aria-label={label}>
      <thead role="rowgroup" className={s.head}>
        <tr role="row">
          <th role="columnheader" scope="col" className={s.name}>Name</th>
          <th role="columnheader" scope="col" className={s.call}>Call</th>
          <th role="columnheader" scope="col" className={s.date}>Made</th>
          <th role="columnheader" scope="col" className={s.move}>Move since</th>
          <th role="columnheader" scope="col" className={s.bench}>S&amp;P 500</th>
          <th role="columnheader" scope="col" className={s.result}>Result</th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rows.map((x, i) => {
          const c = x.call, key = keyOf(c, i);
          const { name, ticker, cls } = nameOf(c);
          return (
            <tr role="row" key={key} className={s.row} data-alone={c.benchPct == null || undefined}>
              <th role="rowheader" scope="row" className={s.name}>
                <span className={s.tile}><AssetTile symbol={pricedOn(c) ?? c.instrument} cls={cls} name={name} size={38} /></span>
                {onOpen
                  ? <button type="button" className={s.open} aria-haspopup="dialog" onClick={() => onOpen(key)}>{name}</button>
                  : name}
                {ticker && <span className={`ui-ticker ${s.tick}`}>{ticker}</span>}
              </th>
              <td role="cell" className={s.call}>{actionLabel(c.action)}</td>
              <td role="cell" className={`${s.date} t-num`}>{fmtDay(c.calledAt)}</td>
              <td role="cell" className={s.move}>{c.actualPct != null ? <Move value={c.actualPct} /> : <Unpriced x={x} today={today} />}</td>
              <td role="cell" className={s.bench}>{c.benchPct != null ? <><span className={s.benchLabel} aria-hidden="true">S&amp;P 500 </span><Move value={c.benchPct} /></> : <span className={s.none}>–</span>}</td>
              <td role="cell" className={s.result} data-outcome={x.outcome}><Result text={resultText(x, today)} /></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** "Open until Jan 14": on a phone, beside the market's move, there is only room for "Open". */
function Result({ text }: { text: string }) {
  const m = text.match(/^(Open|Repeat) (.+)$/);
  return <span className={s.word}>{m ? <>{m[1]}<span className={s.until}> {m[2]}</span></> : text}</span>;
}

/** No price yet: say when it gets one, or that none was found, rather than leave a hole. */
function Unpriced({ x, today }: { x: ScoredCall; today: string }) {
  const from = pricedFrom(x.call);
  if (x.outcome === "open") return <span className={s.soon}>{from > today ? `due ${fmtDay(from)}` : "No price yet"}</span>;
  return <span className={s.none}><span aria-hidden="true">–</span><span className="sr-only">Not priced</span></span>;
}

export function CallTableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className={s.skel} aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i}><span className="ui-skel" style={{ width: `${26 + ((i * 7) % 16)}%` }} /><span className="ui-skel" style={{ width: 62 }} /></div>
      ))}
    </div>
  );
}
