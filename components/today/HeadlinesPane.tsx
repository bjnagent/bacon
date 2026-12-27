"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, CircleAlert, MessageCircle, RefreshCw, SlidersHorizontal, WifiOff } from "lucide-react";
import { AssetTile, Button, Callout, Chip, EmptyState, IconButton, Move, Sheet, toast } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { useApp } from "@/components/app/AppContext";
import OutOfRefreshes from "@/components/watchlist/OutOfRefreshes";
import { lastMove, nameOf, oneRefreshHint, priceKey } from "@/components/watchlist/logic";
import { useUnfollow } from "@/components/watchlist/useUnfollow";
import { apiFetch, ApiError, useApi } from "@/lib/client/api";
import { refreshSeries, useSeries } from "@/lib/client/market";
import { refreshStale, STALE_MS } from "@/lib/client/stale";
import { invalidate } from "@/lib/clientCache";
import { mapClass } from "@/lib/lenses";
import type { PriceSeries } from "@/lib/marketTypes";
import { hasTicker } from "./brief";
import {
  fromParsed, fromRow, matchesFilter, newsFilters, recencyLabel,
  type Headline, type NewsFilter, type NewsParsed, type NewsRow,
} from "./news";
import { useNow } from "./useNow";
import s from "./Headlines.module.css";

const SOURCES = ["All", "Reuters", "Bloomberg", "CNBC", "WSJ", "FT", "Yahoo Finance", "MarketWatch"];

/** A batch pulled here, and the newest saved headline it replaced. */
interface Fresh { items: Headline[]; intro: string | null; note: string | null; over: string | null }

const newestOf = (items: Headline[]) => items.reduce<string | null>((m, n) => (n.createdAt && (!m || n.createdAt > m) ? n.createdAt : m), null);

const tickerOf = (n: Headline) => (hasTicker(n) ? n.ticker.trim().toUpperCase() : null);

/** One headline: what happened, why it matters, who reported it, and how the name it is about last moved. */
function HeadlineRow({ n, series, loading, now }: { n: Headline; series: PriceSeries | null; loading: boolean; now: number }) {
  const app = useApp();
  const sym = tickerOf(n);
  const cls = mapClass(n.cls);
  const name = sym && nameOf({ symbol: sym, asset_class: cls, name: n.company });
  const tracked = sym ? app.isTracked(sym, cls) : false;
  const when = recencyLabel(n.when, n.createdAt, now);
  const move = series && lastMove(series);
  const unfollow = useUnfollow();
  const toggle = () => void (tracked ? unfollow(sym!, cls, name!) : app.trackSymbol(sym!, cls));
  return (
    <li className={s.row} data-bare={!sym || undefined}>
      <div className={s.story}>
        <h2 className={s.head}>
          {sym ? <button type="button" onClick={() => app.openName(sym, cls)}>{n.head}<span className="sr-only">. Open {name}</span></button> : n.head}
        </h2>
        {n.why && <p className={s.why}>{n.why}</p>}
        <p className={s.src}><strong>{n.source || "Newswire"}</strong>{when && <span>{when}</span>}</p>
      </div>
      {sym && (
        <p className={s.name}>
          <AssetTile symbol={sym} cls={cls} name={name} size={34} />
          <strong>{name}</strong>
          {series && <span className={s.spark}><Sparkline points={series.points} width={72} height={30} /></span>}
          {move ? <Move value={move.value} unit={move.unit} /> : !loading && <span className={s.quiet}>No price</span>}
        </p>
      )}
      <div className={s.actions}>
        {sym && (
          <IconButton type="button" label={tracked ? `Following ${name}` : `Follow ${name}`} aria-pressed={tracked} active={tracked} onClick={toggle}>
            <Bookmark />
          </IconButton>
        )}
        <IconButton
          type="button" label="Ask Bacon about this headline"
          onClick={() => app.openChat({
            kind: "news", headline: n.head, ticker: sym || undefined, cls: n.cls,
            title: name || "Headline", sub: "News item", notes: n.why ? `Why it matters: ${n.why}` : undefined,
          })}
        >
          <MessageCircle />
        </IconButton>
      </div>
    </li>
  );
}

/**
 * The headlines as a list you can read: rewritten and credited (the copyright
 * rule lives in the news prompt), each beside the name it is about. The saved
 * batch is read on open; asking for new ones runs a live search and costs one
 * refresh.
 */
export default function HeadlinesPane({ active, onUpdated }: { active: boolean; onUpdated?: (iso: string | null) => void }) {
  const app = useApp();
  const now = useNow();
  const newsApi = useApi<{ items?: NewsRow[] }>("/api/news", 60_000);
  const { refresh: reloadNews } = newsApi;
  const [pulled, setPulled] = useState<Fresh | null>(null);
  const [filter, setFilter] = useState<NewsFilter>("all");
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [optsOpen, setOptsOpen] = useState(false);
  const [source, setSource] = useState("All");
  const [focus, setFocus] = useState("");
  const busy = useRef(false);

  const saved = useMemo(() => (Array.isArray(newsApi.data?.items) ? newsApi.data!.items.map(fromRow) : []), [newsApi.data]);
  // A batch pulled here leads until a later one is saved (by the daily run, or on
  // another device). Its own saved copy coming back doesn't count as later.
  const fresh = pulled && (newestOf(saved) === pulled.over || saved.some((n) => n.head === pulled.items[0]?.head)) ? pulled : null;
  const items = fresh?.items ?? saved;
  const filters = useMemo(() => newsFilters(items), [items]);
  const visible = useMemo(() => items.filter((n) => matchesFilter(n, filter)), [items, filter]);
  const newest = useMemo(() => newestOf(items), [items]);
  useEffect(() => { onUpdated?.(newest); }, [newest, onUpdated]);

  const keyOf = (n: Headline) => { const sym = tickerOf(n); return sym && priceKey(sym, mapClass(n.cls)); };
  const keys = useMemo(() => items.map(keyOf), [items]);
  const prices = useSeries(keys);
  useEffect(() => { if (active) refreshSeries(keys); }, [active, keys]);

  const fetchedAt = useRef(0);
  useEffect(() => { if (newsApi.data) fetchedAt.current = Date.now(); }, [newsApi.data]);
  useEffect(() => {
    // Quietly re-read the saved batch on return if it's old (the nightly run
    // writes headlines too).
    if (!active || busy.current) return;
    if (fetchedAt.current && Date.now() - fetchedAt.current > STALE_MS) void reloadNews();
  }, [active, reloadNews]);

  const getNew = useCallback(async (src: string, foc: string) => {
    if (busy.current) return;
    busy.current = true;
    setFetching(true); setError(null);
    try {
      const d = await apiFetch<{ result?: { intro: string | null; items: NewsParsed[]; note: string | null } }>("/api/news", { body: { source: src, focus: foc.trim() } });
      const parsed = d.result?.items ?? [];
      const at = new Date().toISOString();
      setPulled({ items: parsed.map((n, i) => fromParsed(n, i, at)), intro: d.result?.intro ?? null, note: d.result?.note ?? null, over: newestOf(saved) });
      setFilter("all");
      // Today shows the top few as well.
      invalidate("/api/news");
      refreshStale();
      void app.refreshMe();
      toast(parsed.length ? `${parsed.length} new headline${parsed.length === 1 ? "" : "s"}` : "Nothing new worth showing");
    } catch (err) {
      // A 402 has already opened the paywall.
      if (!(err instanceof ApiError && err.isUpgrade)) setError(err instanceof Error ? err : new Error("Something went wrong."));
    } finally {
      busy.current = false;
      setFetching(false);
    }
  }, [app, saved]);

  const left = app.remaining("update");
  const custom = [source !== "All" && `from ${source}`, focus.trim() && `about ${focus.trim()}`].filter(Boolean).join(", ");
  const initialLoading = newsApi.loading && !newsApi.data && !fresh;
  const loadFailed = !newsApi.data && !!newsApi.error && !fresh;
  const offline = (e: Error | null) => e instanceof ApiError && e.code === "offline";
  const getButton = (
    <Button size="sm" variant="tonal" icon={<RefreshCw />} loading={fetching} onClick={() => void getNew(source, focus)}>
      {fetching ? "Looking for headlines" : "Get new headlines"}
    </Button>
  );

  return (
    <div className={s.pane}>
      <div className={s.bar}>
        {items.length > 0 && (
          <div className={`hscroll ${s.filters}`} role="group" aria-label="Show">
            {filters.map((f) => <Chip key={f.id} pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label} {f.count}</Chip>)}
          </div>
        )}
        {(items.length > 0 || fetching) && (
          <div className={s.get}>
            {left === 0 && !fetching ? <OutOfRefreshes /> : <>{getButton}<IconButton type="button" label="Choose outlet and topic" active={!!custom} onClick={() => setOptsOpen(true)}><SlidersHorizontal /></IconButton></>}
          </div>
        )}
      </div>
      {custom && left !== 0 && <p className={s.note}>New headlines will be {custom}. <button type="button" className={s.inline} onClick={() => { setSource("All"); setFocus(""); }}>Clear</button></p>}

      {error && !fetching && (
        <Callout tone={offline(error) ? "neutral" : "neg"} icon={offline(error) ? <WifiOff /> : <CircleAlert />}>
          <strong>Couldn’t get new headlines.</strong> {error.message}
          <div className={s.calloutActions}><Button size="sm" onClick={() => void getNew(source, focus)}>Try again</Button></div>
        </Callout>
      )}
      {loadFailed && (
        <Callout tone={offline(newsApi.error) ? "neutral" : "neg"} icon={offline(newsApi.error) ? <WifiOff /> : <CircleAlert />}>
          <strong>Couldn’t load the headlines.</strong> {newsApi.error?.message}
          <div className={s.calloutActions}><Button size="sm" onClick={() => void reloadNews()}>Try again</Button></div>
        </Callout>
      )}
      {fetching && <p className={s.note} role="status">Reading what the outlets are reporting. This takes about half a minute.</p>}
      {fresh?.intro && !fetching && <p className={s.intro}>{fresh.intro}</p>}

      {initialLoading && (
        <div className={s.list} aria-busy="true" aria-label="Loading headlines">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={s.row} aria-hidden="true">
              <div className={s.story}>
                <span className={`ui-skel ${s.skel}`} style={{ width: i % 2 ? "70%" : "88%", height: 17 }} />
                <span className={`ui-skel ${s.skel}`} style={{ width: "94%" }} />
                <span className={`ui-skel ${s.skel}`} style={{ width: 110 }} />
              </div>
            </div>
          ))}
        </div>
      )}

      {!initialLoading && !loadFailed && items.length === 0 && !fetching && (
        <EmptyState
          title={fresh ? "Nothing new worth showing" : "No headlines yet"}
          body={`Bacon looks for business news that could move a price, rewrites it in a line and credits the outlet. ${left === 0 ? "" : oneRefreshHint(left)}`}
          actions={left === 0 ? <OutOfRefreshes /> : <Button variant="primary" icon={<RefreshCw />} onClick={() => void getNew(source, focus)}>Get headlines</Button>}
        />
      )}

      {items.length > 0 && visible.length === 0 && (
        <p className={s.none}>None of these read as {filters.find((f) => f.id === filter)?.label.toLowerCase() ?? "a match"}. <button type="button" className={s.inline} onClick={() => setFilter("all")}>Show all {items.length}</button></p>
      )}

      {visible.length > 0 && (
        <ul className={s.list} aria-busy={fetching || undefined}>
          {visible.map((n) => <HeadlineRow key={n.key} n={n} series={prices.get(keyOf(n))} loading={prices.loading} now={now} />)}
        </ul>
      )}

      {items.length > 0 && (
        <p className={s.foot}>
          {fresh?.note ? `${fresh.note} ` : ""}Moves are for the last session, not since the headline.
          {left != null && left > 0 && ` Getting new ones uses 1 of your ${left} refreshes left this month.`}
        </p>
      )}

      <Sheet
        open={optsOpen} onClose={() => setOptsOpen(false)} title="Which headlines?" initialFocus="sheet"
        footer={
          <Button variant="primary" block icon={<RefreshCw />} disabled={fetching} onClick={() => { setOptsOpen(false); void getNew(source, focus); }}>
            Get new headlines
          </Button>
        }
      >
        <div className={s.opts}>
          <div className="ui-field">
            <span className="ui-label" id="news-outlet">Outlet</span>
            <div className="row-wrap" role="group" aria-labelledby="news-outlet">
              {SOURCES.map((x) => <Chip key={x} pressed={source === x} onClick={() => setSource(x)}>{x}</Chip>)}
            </div>
          </div>
          <label className="ui-field">
            <span className="ui-label">Topic</span>
            <input
              className="ui-input" value={focus} maxLength={200} enterKeyHint="go"
              placeholder="Semiconductors, the Fed, energy"
              onChange={(e) => setFocus(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { setOptsOpen(false); void getNew(source, focus); } }}
            />
            <span className="ui-hint">Leave it blank for the whole market.</span>
          </label>
          <p className={s.note}>{oneRefreshHint(left)}</p>
        </div>
      </Sheet>
    </div>
  );
}
