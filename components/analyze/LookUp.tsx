"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { CircleAlert, Search } from "lucide-react";
import { Button, Callout, Move, PriceText, Section, Skeleton } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { useApp } from "@/components/app/AppContext";
import { FINE_POINTER } from "@/components/chat/useMedia";
import { ago } from "@/components/today/brief";
import { useNow } from "@/components/today/useNow";
import { useApi } from "@/lib/client/api";
import { useCompanies } from "@/lib/client/companies";
import { refreshSeries, useSeries } from "@/lib/client/market";
import { shortName, tickerTag } from "@/lib/displayName";
import { relTime } from "@/lib/lenses";
import type { DailyBriefResponse, PriceSeries } from "@/lib/marketTypes";
import type { AnalysisListItem } from "@/lib/analysisStore";
import { useAllowance } from "./useAllowance";
import { verdictWord } from "./model";
import { identify, lookUp, tagFor, typedName, type Known } from "./name";
import { useMedia } from "./useMedia";
import s from "./LookUp.module.css";

const STALE_MS = 2 * 60_000;
/** One of each kind, so the breadth is obvious without a sentence about it. */
const EXAMPLES: [string, string, string][] = [["NVDA", "NVDA", "Equity / Stock"], ["Gold", "GC=F", "Commodity"], ["USD/JPY", "USD/JPY", "FX / Currency pair"], ["Bitcoin", "BTC", "Crypto"]];

/** Price and move, or nothing: a name we can't price gets no figure. */
function Price({ series }: { series: PriceSeries | null }) {
  if (!series) return null;
  const rate = series.kind === "rate";
  return (
    <span className={s.px}>
      <PriceText series={series} className={s.last} />
      <Move value={rate ? series.change : series.changePct} unit={rate ? "pt" : "%"} />
    </span>
  );
}

const Spark = ({ series }: { series: PriceSeries | null }) => (series ? <Sparkline points={series.points} width={64} height={30} /> : null);

export default function LookUp({ active, version, onOpen }: {
  /** On screen (this tab, and not showing a name). */
  active: boolean;
  /** Bumped when history changes elsewhere (a run was filed). */
  version: number;
  onOpen: (item: AnalysisListItem) => void;
}) {
  const app = useApp();
  const now = useNow();
  const allowance = useAllowance();
  const fine = useMedia(FINE_POINTER);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const recent = useApi<{ items: AnalysisListItem[] }>("/api/analyses", 60_000);
  const briefApi = useApi<DailyBriefResponse>("/api/brief", 5 * 60_000);
  const loadedAt = useRef(0);
  const seenVersion = useRef(version);
  const { data, refresh } = recent;
  useEffect(() => { if (data) loadedAt.current = Date.now(); }, [data]);
  // Kept mounted while hidden: refresh on return only when stale or changed.
  useEffect(() => {
    if (!active) return;
    const changed = seenVersion.current !== version;
    if (!changed && Date.now() - loadedAt.current < STALE_MS) return;
    seenVersion.current = version;
    const t = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(t);
  }, [active, version, refresh]);

  // With a real keyboard, arriving here means "start typing". On a phone the
  // keyboard would cover the page, so it waits to be asked.
  useEffect(() => {
    if (!active || !fine) return;
    const id = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [active, fine]);

  const items = useMemo(() => recent.data?.items ?? [], [recent.data]);
  const ideas = useMemo(() => briefApi.data?.brief?.items ?? [], [briefApi.data]);
  const rows = useMemo(() => items.map((it) => ({ it, id: identify(it.symbol, [{ cls: it.asset_class, sure: true }]) })), [items]);

  // ---- what's typed --------------------------------------------------------------
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const known = useMemo<Known[]>(() => [
    ...app.watchlist.map((w) => ({ symbol: w.symbol, cls: w.asset_class, name: "", from: "You track it" })),
    ...ideas.filter((o) => o.symbol || o.ticker).map((o) => ({ symbol: o.symbol || o.ticker, cls: o.cls, name: o.name, from: "In today’s brief" })),
    ...items.map((it) => ({ symbol: it.symbol, cls: it.asset_class, name: typedName(it), from: "Analyzed before" })),
  ], [app.watchlist, ideas, items]);
  const companies = useCompanies(query, active);
  const options = useMemo(() => lookUp(query, known, companies), [query, known, companies]);
  const pos = Math.min(at, Math.max(options.length - 1, 0));

  // Price the likeliest answers once the typing pauses, not on every letter.
  const [typed, setTyped] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTyped(query), 280);
    return () => clearTimeout(t);
  }, [query]);
  const symbols = useMemo(() => [
    ...rows.map((r) => r.id.priceKey), ...ideas.map((o) => o.symbol), ...app.watchlist.map((w) => identify(w.symbol, [{ cls: w.asset_class, sure: true }]).priceKey),
  ], [rows, ideas, app.watchlist]);
  const prices = useSeries(symbols);
  const typedKeys = useMemo(() => (typed === query ? options.slice(0, 3).map((o) => o.priceKey) : []), [typed, query, options]);
  const typedPrices = useSeries(typedKeys);
  useEffect(() => { if (active) refreshSeries(symbols); }, [active, symbols]);

  const go = (o: { symbol: string; cls: string }) => {
    app.openName(o.symbol, o.cls);
    setQuery("");
    setAt(0);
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
    } else if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); setAt(0); }
  };

  const typing = query.trim().length > 0;
  const showRecent = !(recent.data && !items.length);

  return (
    <div className="page">
      <div>
        <h1 className="sr-only">Look up</h1>
        <form role="search" onSubmit={submit} className={s.find}>
          <label htmlFor={`${listId}-q`} className={s.label}>Look up any stock, fund, currency, crypto or commodity</label>
          <div className={s.line}>
            <Search aria-hidden="true" />
            <input
              ref={inputRef} id={`${listId}-q`} className={s.input} type="search" inputMode="search" enterKeyHint="go"
              autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false}
              placeholder="Ticker or name" value={query} maxLength={60}
              role="combobox" aria-expanded={typing} aria-controls={listId} aria-autocomplete="list"
              aria-activedescendant={typing && options[pos] ? `${listId}-${pos}` : undefined}
              onChange={(e) => { setQuery(e.target.value); setAt(0); }} onKeyDown={onKey}
            />
            {typing && <Button type="submit" size="sm" variant="primary">Open</Button>}
          </div>
        </form>

        {typing ? (
          <div id={listId} role="listbox" aria-label="Matches" className={s.options}>
            {options.map((o, i) => {
              const series = prices.get(o.priceKey) ?? typedPrices.get(o.priceKey);
              const waiting = !series && (query !== typed || typedPrices.loading);
              return (
                // A listbox option, not a button: focus stays in the field and
                // the arrow keys move the highlight.
                <div
                  key={o.id} id={`${listId}-${i}`} role="option" aria-selected={i === pos} className={s.row} data-bare={!series || undefined}
                  onPointerEnter={(e) => { if (e.pointerType === "mouse") setAt(i); }} onMouseDown={(e) => e.preventDefault()} onClick={() => go(o)}
                >
                  <span className={s.what}><span className={s.name}>{o.title}</span><span className={s.sub}>{o.guess && !series && !waiting ? "No price found under this ticker" : o.sub}</span></span>
                  <Spark series={series} />
                  <Price series={series} />
                </div>
              );
            })}
          </div>
        ) : (
          <p className={s.hint}>
            {recent.data && !items.length
              ? EXAMPLES.map(([label, sym, cls]) => <button key={sym} type="button" onClick={() => go({ symbol: sym, cls })}>{label}</button>)
              : allowance
                ? <>Opening a name is free. {allowance.out ? `You’ve used all ${allowance.limit} full analyses this month.` : `${allowance.left} of ${allowance.limit} full analyses left this month.`}{" "}{allowance.low && <button type="button" onClick={allowance.upgrade}>Get more</button>}</>
                : "Opening a name is free."}
          </p>
        )}
      </div>

      {!typing && (
        <div className={s.cols} data-both={(showRecent && ideas.length > 0) || undefined}>
          {showRecent && (
            <Section title="Recent" sub="Full analyses you’ve run. Opening one again is free.">
              {recent.error && !recent.data ? (
                <Callout tone="neg" icon={<CircleAlert />}>
                  <strong>Couldn’t load your recent names.</strong> {recent.error.message}
                  <div className={s.after}><Button size="sm" onClick={() => void recent.refresh()}>Try again</Button></div>
                </Callout>
              ) : !recent.data ? (
                <div className={s.rows} aria-hidden="true">
                  {[0, 1, 2].map((i) => <div key={i} className={s.row} data-bare=""><Skeleton lines={2} style={{ maxWidth: 220 }} /></div>)}
                </div>
              ) : (
                <div className={s.rows}>
                  {rows.map(({ it, id }) => {
                    const series = prices.get(id.priceKey);
                    const title = id.name || typedName(it) || id.title;
                    const tag = tagFor(id, title);
                    return (
                      <button key={it.id} type="button" className={s.row} data-bare={!series || undefined} onClick={() => onOpen(it)}>
                        <span className={s.what}>
                          <span className={s.name}>{title}{tag && <span className={`ui-ticker ${s.tick}`}>{tag}</span>}</span>
                          <span className={s.sub}><strong>{verdictWord(it)}</strong>, {relTime(it.created_at)}</span>
                        </span>
                        <Spark series={series} />
                        <Price series={series} />
                      </button>
                    );
                  })}
                </div>
              )}
            </Section>
          )}
          {ideas.length > 0 && (
            <Section title="In today’s brief" sub={briefApi.data?.brief?.generatedAt ? `Written ${ago(briefApi.data.brief.generatedAt, now)}` : undefined}>
              <div className={s.rows}>
                {ideas.map((o) => {
                  const series = prices.get(o.symbol);
                  const sym = o.symbol || o.ticker || o.name;
                  const title = o.name || shortName(sym, o.cls);
                  const tag = tickerTag(o.ticker, title);
                  return (
                    <button key={o.id} type="button" className={s.row} data-bare={!series || undefined} onClick={() => app.openName(sym, o.cls)}>
                      <span className={s.what}>
                        <span className={s.name}>{title}{tag && <span className={`ui-ticker ${s.tick}`}>{tag}</span>}</span>
                        <span className={s.sub}>{o.verb && <strong>{o.verb}</strong>}{o.verb && o.hook ? ", " : ""}{o.hook}</span>
                      </span>
                      <Spark series={series} />
                      <Price series={series} />
                    </button>
                  );
                })}
              </div>
            </Section>
          )}
        </div>
      )}

      <p className={s.foot}>Research, not investment advice.</p>
    </div>
  );
}
