"use client";

import { useCallback, useEffect, useMemo } from "react";
import { ChevronLeft } from "lucide-react";
import { Button, Skeleton, toast } from "@/components/ui";
import { PriceChart } from "@/components/charts/PriceChart";
import { useApp } from "@/components/app/AppContext";
import { ideaChatContext } from "@/components/today/brief";
import { useNow } from "@/components/today/useNow";
import type { RecordPayload } from "@/components/record/recordModel";
import { useApi } from "@/lib/client/api";
import { refreshSeries, useMarket, useSeries } from "@/lib/client/market";
import { paths } from "@/lib/client/routes";
import { invalidate } from "@/lib/clientCache";
import { shortName } from "@/lib/displayName";
import { needsClass } from "@/lib/instruments";
import { relTime } from "@/lib/lenses";
import { isNative, share } from "@/lib/native";
import type { LookupResponse } from "@/lib/companies";
import type { DailyBriefResponse, SeriesResponse } from "@/lib/marketTypes";
import type { WatchRow } from "@/lib/types";
import { symbolKey, type AnalysisListItem, type AnalysisMeta } from "@/lib/analysisStore";
import FullAnalysis from "./FullAnalysis";
import NameHead from "./NameHead";
import NotFound from "./NotFound";
import PastCalls from "./PastCalls";
import Saying from "./Saying";
import TVLink from "./TVLink";
import { chatNotes } from "./model";
import { useCompanyName } from "@/lib/client/companies";
import { useUnfollow } from "@/components/watchlist/useUnfollow";
import { STOCK, callsFor, chartMarks, identify, ideaFor, isSame, readsLikeName, runsFor, type ClassHint } from "./name";
import { useAllowance } from "./useAllowance";
import { useAnalysis, type OpenRequest } from "./useAnalysis";
import { DESKTOP, useMedia } from "./useMedia";
import s from "./Name.module.css";

/**
 * THE page for a name. Everything down to "Full analysis" is free and instant:
 * the price and where it usually goes, what Bacon says now, and how its past
 * calls here turned out. The full analysis is one section of it, and only runs
 * when someone presses the button that says what it costs.
 */
export default function NamePage({ symbol, active, open, onBack, onChanged }: {
  symbol: string;
  active: boolean;
  open: OpenRequest | null;
  onBack: () => void;
  /** History changed (a run was filed or a shared copy added). */
  onChanged: () => void;
}) {
  const app = useApp();
  const { refreshMe, nameFrom: from } = app;
  const now = useNow();
  const desktop = useMedia(DESKTOP);
  const allowance = useAllowance();
  const market = useMarket();
  const clock = market.data?.clock ?? null;

  const briefApi = useApi<DailyBriefResponse>("/api/brief", 5 * 60_000);
  const recordApi = useApi<RecordPayload>("/api/calibration", 10 * 60_000);
  const runsApi = useApi<{ items: AnalysisListItem[] }>("/api/analyses", 60_000);
  const brief = briefApi.data?.brief ?? null;

  // ---- which instrument this is -----------------------------------------------
  const request = app.analyzeRequest && symbolKey(app.analyzeRequest.asset) === symbolKey(symbol) ? app.analyzeRequest : null;
  const same = (x: string | null | undefined) => symbolKey(x) === symbolKey(symbol);
  const hints: ClassHint[] = [
    { cls: request?.cls },
    { cls: app.watchlist.find((w) => same(w.symbol))?.asset_class, sure: true },
    { cls: brief?.items?.find((o) => same(o.symbol) || same(o.ticker))?.cls },
    { cls: runsApi.data?.items?.find((it) => same(it.symbol) || same(it.query))?.asset_class, sure: true },
  ];
  const settled = hints.find((h) => h.cls && (h.sure || h.cls !== STOCK))?.cls ?? null;
  const hintKey = JSON.stringify(hints);
  const id = useMemo(() => identify(symbol, JSON.parse(hintKey) as ClassHint[]), [symbol, hintKey]);
  // "HG" is copper or an insurer: wait for whatever can say which, rather than
  // showing one company's price and then another's.
  const deciding = needsClass(symbol) && !settled && (!app.watchlistLoaded || (briefApi.loading && !briefApi.data));

  // ---- the analysis ------------------------------------------------------------
  const onSettled = useCallback((meta: AnalysisMeta | null, how: "run" | "load") => {
    if (how === "run") void refreshMe();
    if (!meta) return;
    if (meta.cache !== "own" || how === "run") { invalidate("/api/analyses"); onChanged(); }
    // An explicit run answered from history: say why it was instant and free.
    if (how === "run" && meta.cache !== "miss") {
      const age = relTime(meta.generatedAt) ?? "recently";
      toast.info(meta.cache === "hit" ? `Another member’s analysis from ${age}. It didn’t use your allowance.` : `Your analysis from ${age}. It didn’t use your allowance.`);
    }
  }, [refreshMe, onChanged]);
  const api = useAnalysis(symbol, {
    request: app.analyzeRequest, open, asset: id.asset, ready: !deciding, onSettled,
    // "Stock" is also what the app says when it was never told: only insist on a
    // class something settled, or the letters need.
    cls: settled || needsClass(symbol) ? id.cls : null,
  });
  const { meta, briefing, phase } = api.state;
  const resolved = meta?.resolved && meta.resolved !== symbol ? meta.resolved : null;

  // ---- what is already known ------------------------------------------------------
  const calls = useMemo(() => callsFor(recordApi.data?.calls, id), [recordApi.data, id]);
  const idea = useMemo(() => ideaFor(brief?.items, id), [brief, id]);
  const mine = app.watchlist.find((w) => isSame(id, w.symbol, w.asset_class));
  const watchApi = useApi<{ items: Partial<WatchRow>[] }>(mine && !idea ? "/api/watchlist" : null, 30_000);
  const watch = watchApi.data?.items?.find((w) => isSame(id, w.symbol, w.asset_class)) ?? null;
  const older = phase === "none" ? runsFor(runsApi.data?.items, id)[0] ?? null : null;
  // Whether the report section has one, now or from before; null until that is known.
  const reported = phase === "checking" || (phase === "none" && runsApi.loading && !runsApi.data) ? null : phase !== "none" || !!older;

  // ---- prices ------------------------------------------------------------------------
  const hasCalls = calls.length > 0;
  const keys = useMemo(() => [deciding ? null : id.priceKey, resolved, hasCalls ? "SPY" : null], [deciding, id.priceKey, resolved, hasCalls]);
  const prices = useSeries(keys);
  useEffect(() => { if (active) refreshSeries(keys); }, [active, keys]);
  const shared = deciding ? null : prices.get(id.priceKey) ?? prices.get(resolved);
  const missing = !shared && !deciding && !prices.loading;
  // The shared prices don't say whether there is none or the request failed, so
  // this name is asked about once more by itself. It also means Try again goes
  // out at once instead of waiting for the shared prices to be due.
  const alone = useApi<SeriesResponse>(missing ? `/api/series?symbols=${encodeURIComponent(id.priceKey)}&days=130` : null, 5 * 60_000);
  const series = deciding ? null : shared ?? alone.data?.series?.[id.priceKey.trim().toUpperCase()] ?? null;
  // A symbol the route won't even look up has no price either.
  const unpriced = missing && !series && (!!alone.data || alone.error?.code === "bad_request");
  const priceError = missing && !series && !unpriced && !alone.loading ? alone.error : null;
  const loading = !series && !unpriced && !priceError;
  const failed = !!priceError;
  useEffect(() => {
    if (!active || !failed) return;
    const t = setInterval(() => refreshSeries(keys), 35_000);
    return () => clearInterval(t);
  }, [active, failed, keys]);
  const marks = useMemo(
    () => (series ? chartMarks({ calls, idea, points: series.points, gap: desktop ? 18 : 56 }) : []),
    [series, calls, idea, desktop],
  );

  const real = series && series.label !== series.symbol && series.label !== series.priced && series.label !== id.shown ? series.label : null;
  const listed = useCompanyName(!deciding && (!id.ins || id.ins.kind === "equity" || id.ins.kind === "etf") ? id.shown || symbol : null);
  const name = id.name ?? (idea?.name || null) ?? real ?? listed ?? id.title;

  // ---- a name nobody lists ----------------------------------------------------------------
  // With no price, no listing and nothing on file, and not even a word: there is
  // nothing to report on, so nothing here offers to spend one.
  const blank = !series && !idea && !hasCalls && !mine && reported === false && !readsLikeName(id) && (!id.ins || id.ins.kind === "equity" || id.ins.kind === "etf");
  const lookup = useApi<LookupResponse>(blank && unpriced ? `/api/lookup?q=${encodeURIComponent(symbol.toLowerCase())}` : null, 60 * 60_000);
  const near = lookup.data?.matches ?? [];
  const lost = blank && unpriced && !!lookup.data && !near.some((c) => isSame(id, c.symbol));
  const unsure = blank && !lost && (loading || (unpriced && !lookup.data && !lookup.error));

  const said = id.ins?.kind === "index" ? `the ${name}` : name;
  // The caption under the chart names the instrument: use the name on the page.
  const drawn = useMemo(() => (series ? { ...series, label: name } : null), [series, name]);

  // ---- actions --------------------------------------------------------------------------
  // Filed under the symbol; never shown.
  const trackAs = mine?.symbol ?? meta?.resolved ?? (id.shown || symbol);
  const cls = meta?.assetClass ?? id.cls;
  const tracked = !!mine || app.isTracked(trackAs);
  const unfollow = useUnfollow();
  const toggleTrack = async () => {
    if (!tracked) { await app.trackSymbol(trackAs, cls); return; }
    await unfollow(trackAs, mine?.asset_class ?? cls, name);
  };
  const ask = () => {
    const notes = chatNotes(briefing);
    if (!notes && idea) { app.openChat(ideaChatContext(idea)); return; }
    const title = name.length <= 24 ? name : shortName(trackAs, cls);
    app.openChat({ kind: "asset", asset: trackAs, cls, title, sub: notes ? "from the full report" : id.word.toLowerCase(), notes });
  };
  const doShare = async () => {
    const sheet = isNative() || typeof navigator.share === "function";
    const ok = await share({ title: `${name} on Bacon`, text: `${name}: the price, Bacon’s view and how its calls have gone.`, url: `${window.location.origin}${paths.analyze(symbol)}` });
    if (ok && !sheet) toast("Link copied");
  };

  // What Bacon says comes from these; any that failed could hold something.
  const sources = [briefApi, recordApi, runsApi, ...(mine && !idea ? [watchApi] : [])].filter((a) => a.error && !a.data);
  const reload = () => {
    if (priceError) void alone.refresh();
    for (const a of sources) void a.refresh();
  };

  const back = (
    <div className={s.back}>
      <Button variant="ghost" size="sm" icon={<ChevronLeft />} onClick={from ? () => app.navigate(from.path) : onBack} feedback={false}>{from?.label ?? "Search"}</Button>
    </div>
  );
  if (lost) return <div className="page">{back}<NotFound symbol={symbol} near={near} active={active} /></div>;

  return (
    <div className="page">
      {back}

      <NameHead
        id={id} name={name} series={series} loading={loading} clock={clock} matched={resolved ? shortName(resolved, meta?.assetClass) : null} tracked={tracked}
        onTrack={() => void toggleTrack()} onAsk={ask} onShare={() => void doShare()} onOther={(o) => app.openName(o.symbol, o.cls)}
      />

      {drawn ? (
        <div className={s.chart}>
          <PriceChart series={drawn} height={desktop ? 320 : 250} marks={marks} />
          <div className={s.tv}><TVLink sym={drawn.priced} plain /></div>
        </div>
      ) : loading ? (
        <Skeleton height={desktop ? 420 : 370} style={{ borderRadius: 28 }} />
      ) : priceError ? (
        <div className={s.noPrice} role="alert">
          <h2>Couldn’t load the price</h2>
          <p>{priceError.code === "offline" ? "Check your connection, then try again." : "That’s a problem on our side, not with this name."}</p>
          <Button size="sm" className={s.retry} onClick={reload}>Try again</Button>
        </div>
      ) : (
        <div className={s.noPrice}>
          <h2>No price for {said}</h2>
          <p>
            {id.ins
              ? "Bacon couldn’t get daily prices for this symbol. If you typed a company name, try its ticker instead."
              : "Bacon prices names by their symbol. If this is a company, look it up by its ticker."}{" "}
            <button type="button" className={s.link} onClick={onBack}>Search for something else</button>
          </p>
        </div>
      )}

      <Saying
        idea={idea} briefDate={brief?.briefDate ?? null} now={now} watch={watch} series={series} name={said}
        reported={reported} failed={sources.length > 0} onRetry={reload}
        loading={(briefApi.loading && !briefApi.data) || (!!mine && watchApi.loading && !watchApi.data)}
        onBrief={() => app.navigate(paths.today())}
        calls={hasCalls ? (
          <PastCalls
            calls={calls} series={series} spy={prices.get("SPY")} today={clock?.today ?? (now ? new Date(now).toISOString().slice(0, 10) : "")}
            onRecord={() => app.navigate(paths.record())}
          />
        ) : undefined}
      />

      <FullAnalysis api={api} name={name} asset={id.asset} cls={id.cls} series={series} allowance={allowance} older={older} unsure={unsure} now={now} />

      <p className={s.foot}>
        Written by AI from live sources. Research, not investment advice.
      </p>
    </div>
  );
}
