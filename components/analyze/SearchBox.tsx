"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Search } from "lucide-react";
import { AssetTile, Button, DayMove, PriceText } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { useApp } from "@/components/app/AppContext";
import { FINE_POINTER } from "@/components/chat/useMedia";
import { useCompanies } from "@/lib/client/companies";
import { useSeries } from "@/lib/client/market";
import type { PriceSeries } from "@/lib/marketTypes";
import { lookUp, type Known } from "./name";
import { useMedia } from "./useMedia";
import s from "./LookUp.module.css";

const NOTHING_KNOWN: Known[] = [];

/** Price and move, or nothing: a name we can't price gets no figure. */
export function Price({ series }: { series: PriceSeries | null }) {
  if (!series) return null;
  return <span className={s.px}><PriceText series={series} className={s.last} /><DayMove series={series} /></span>;
}

export const Spark = ({ series }: { series: PriceSeries | null }) => (series ? <Sparkline points={series.points} width={64} height={30} /> : null);

/** The search field and, once something is typed, what it could mean. Opening one is free. */
export default function SearchBox({ query, onQuery, active, known = NOTHING_KNOWN }: {
  query: string;
  onQuery: (q: string) => void;
  /** On screen, so it may take the keyboard and look things up. */
  active: boolean;
  /** Names this member already has. */
  known?: Known[];
}) {
  const app = useApp();
  const fine = useMedia(FINE_POINTER);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  // With a real keyboard, arriving here means "start typing". On a phone the
  // keyboard would cover the page, so it waits to be asked.
  useEffect(() => {
    if (!active || !fine) return;
    const id = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [active, fine]);

  const [at, setAt] = useState(0);
  const companies = useCompanies(query, active);
  const options = useMemo(() => lookUp(query, known, companies), [query, known, companies]);
  const pos = Math.min(at, Math.max(options.length - 1, 0));

  // Price the likeliest answers once the typing pauses, not on every letter.
  const [typed, setTyped] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTyped(query), 280);
    return () => clearTimeout(t);
  }, [query]);
  const typedKeys = useMemo(() => (typed === query ? options.slice(0, 3).map((o) => o.priceKey) : []), [typed, query, options]);
  const prices = useSeries(typedKeys);

  const change = (q: string) => { onQuery(q); setAt(0); };
  const go = (o: { symbol: string; cls: string }) => {
    app.openName(o.symbol, o.cls);
    change("");
    inputRef.current?.blur();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (options[pos]) go(options[pos]); else inputRef.current?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!options.length) return;
      e.preventDefault();
      setAt((pos + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
    } else if (e.key === "Escape" && query) { e.preventDefault(); change(""); }
  };

  const typing = query.trim().length > 0;

  return (
    <>
      <form role="search" onSubmit={submit}>
        <label htmlFor={`${listId}-q`} className="sr-only">Company, ticker, coin, currency or commodity</label>
        <div className={s.line}>
          <Search aria-hidden="true" />
          <input
            ref={inputRef} id={`${listId}-q`} className={s.input} type="search" inputMode="search" enterKeyHint="go"
            autoComplete="off" autoCorrect="off" autoCapitalize="words" spellCheck={false}
            placeholder="Try Nike, BTC or gold" value={query} maxLength={60}
            role="combobox" aria-expanded={typing} aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={typing && options[pos] ? `${listId}-${pos}` : undefined}
            onChange={(e) => change(e.target.value)} onKeyDown={onKey}
          />
          {typing && <Button type="submit" size="sm" variant="primary">Open</Button>}
        </div>
      </form>

      {typing && (
        <div id={listId} role="listbox" aria-label="Matches" className={s.options}>
          {options.map((o, i) => {
            const series = prices.get(o.priceKey);
            const waiting = !series && (query !== typed || prices.loading);
            return (
              // A listbox option, not a button: focus stays in the field and
              // the arrow keys move the highlight.
              <div
                key={o.id} id={`${listId}-${i}`} role="option" aria-selected={i === pos} className={s.row} data-bare={!series || undefined}
                onPointerEnter={(e) => { if (e.pointerType === "mouse") setAt(i); }} onMouseDown={(e) => e.preventDefault()} onClick={() => go(o)}
              >
                <AssetTile symbol={o.symbol} cls={o.cls} name={o.title} />
                <span className={s.what}><span className={s.name}>{o.title}</span><span className={s.sub}>{o.guess && !series && !waiting ? "No price found under this ticker" : o.sub}</span></span>
                <Spark series={series} />
                <Price series={series} />
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
