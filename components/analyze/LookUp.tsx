"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert } from "lucide-react";
import { AssetTile, Button, Callout, DayMove, Section, Skeleton } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { standing } from "@/components/today/brief";
import { useApi } from "@/lib/client/api";
import { refreshSeries, useSeries } from "@/lib/client/market";
import { shortName, tickerTag } from "@/lib/displayName";
import { relTime } from "@/lib/lenses";
import type { DailyBriefResponse } from "@/lib/marketTypes";
import type { AnalysisListItem } from "@/lib/analysisStore";
import SearchBox, { Price, Spark } from "./SearchBox";
import { verdictWord } from "./model";
import { identify, tagFor, typedName, type Known } from "./name";
import s from "./LookUp.module.css";

const STALE_MS = 2 * 60_000;
/** One tap away before anything is typed: names most people know, one of each kind. */
const POPULAR: [name: string, symbol: string, cls: string][] = [
  ["Nvidia", "NVDA", "Equity / Stock"], ["Apple", "AAPL", "Equity / Stock"], ["Tesla", "TSLA", "Equity / Stock"], ["Bitcoin", "BTC", "Crypto"],
  ["Gold", "GC=F", "Commodity"], ["S&P 500", "SPY", "ETF / Fund"], ["Oil", "CL=F", "Commodity"], ["USD/JPY", "USD/JPY", "FX / Currency pair"],
];

export default function LookUp({ active, version, onOpen }: {
  /** On screen (this tab, and not showing a name). */
  active: boolean;
  /** Bumped when history changes elsewhere (a run was filed). */
  version: number;
  onOpen: (item: AnalysisListItem) => void;
}) {
  const app = useApp();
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

  const items = useMemo(() => recent.data?.items ?? [], [recent.data]);
  const ideas = useMemo(() => briefApi.data?.brief?.items ?? [], [briefApi.data]);
  const rows = useMemo(() => items.map((it) => ({ it, id: identify(it.symbol, [{ cls: it.asset_class, sure: true }]) })), [items]);

  const [query, setQuery] = useState("");
  const known = useMemo<Known[]>(() => [
    ...app.watchlist.map((w) => ({ symbol: w.symbol, cls: w.asset_class, name: w.name ?? "", from: "Following" })),
    ...ideas.filter((o) => o.symbol || o.ticker).map((o) => ({ symbol: o.symbol || o.ticker, cls: o.cls, name: o.name, from: "In the latest brief" })),
    ...items.map((it) => ({ symbol: it.symbol, cls: it.asset_class, name: typedName(it), from: "Analyzed before" })),
  ], [app.watchlist, ideas, items]);
  const symbols = useMemo(() => [
    ...POPULAR.map(([, sym]) => sym), ...rows.map((r) => r.id.priceKey), ...ideas.map((o) => o.symbol), ...app.watchlist.map((w) => identify(w.symbol, [{ cls: w.asset_class, sure: true }]).priceKey),
  ], [rows, ideas, app.watchlist]);
  const prices = useSeries(symbols);
  useEffect(() => { if (active) refreshSeries(symbols); }, [active, symbols]);

  const typing = query.trim().length > 0;
  const showRecent = !(recent.data && !items.length);

  return (
    <div className="page">
      <div>
        <h1 className={`page-title ${s.title}`}>Search</h1>
        <SearchBox query={query} onQuery={setQuery} active={active} known={known} />
        {!typing && (
          <div className={s.popular} role="group" aria-label="Popular">
            {POPULAR.map(([label, sym, cls]) => {
              const series = prices.get(sym);
              return (
                <button key={sym} type="button" onClick={() => app.openName(sym, cls)}>
                  <AssetTile symbol={sym} cls={cls} name={label} size={40} />
                  <span className={s.popName}>{label}</span>
                  {series ? <DayMove series={series} /> : <span className={s.sub}>&nbsp;</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!typing && (
        <div className={s.cols} data-both={(showRecent && ideas.length > 0) || undefined}>
          {showRecent && (
            <Section title="Your reports">
              {recent.error && !recent.data ? (
                <Callout tone="neg" icon={<CircleAlert />}>
                  <strong>Couldn’t load your reports.</strong> {recent.error.message}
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
                    const title = id.name || it.company || typedName(it) || id.title;
                    const tag = tagFor(id, title);
                    return (
                      <button key={it.id} type="button" className={s.row} data-bare={!series || undefined} onClick={() => onOpen(it)}>
                        <AssetTile symbol={it.symbol} cls={it.asset_class} name={title} />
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
            <Section title="Latest ideas">
              <div className={s.rows}>
                {ideas.map((o) => {
                  const series = prices.get(o.symbol);
                  const sym = o.symbol || o.ticker || o.name;
                  const title = o.name || shortName(sym, o.cls);
                  const tag = tickerTag(o.ticker, title);
                  return (
                    <button key={o.id} type="button" className={s.row} data-bare={!series || undefined} onClick={() => app.openName(sym, o.cls)}>
                      <AssetTile symbol={o.symbol ?? o.ticker} cls={o.cls} name={title} />
                      <span className={s.what}>
                        <span className={s.name}>{title}{tag && <span className={`ui-ticker ${s.tick}`}>{tag}</span>}</span>
                        <span className={s.sub}>{o.verb && <strong>{o.verb}</strong>}{o.verb && ", "}{standing(o).toLowerCase()}</span>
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
    </div>
  );
}
