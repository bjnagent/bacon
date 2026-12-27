"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, CircleAlert, Lock, RefreshCw, WifiOff } from "lucide-react";
import { Button, Callout, IconButton, PageHeader, Section, Sheet, toast } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { ApiError } from "@/lib/client/api";
import { refreshSeries, useMarket, useSeries } from "@/lib/client/market";
import { paths } from "@/lib/client/routes";
import { mapClass } from "@/lib/lenses";
import { share } from "@/lib/native";
import { track } from "@/lib/track";
import type { Idea } from "@/lib/marketTypes";
import { ExampleIdeas, ExampleTop } from "@/components/today/ExampleBrief";
import HeadlinesPane from "@/components/today/HeadlinesPane";
import HeadlinesPeek from "@/components/today/HeadlinesPeek";
import Hero from "@/components/today/Hero";
import Ideas, { type IdeaActions } from "@/components/today/Ideas";
import MarketStrip from "@/components/today/MarketStrip";
import PickThemes from "@/components/today/PickThemes";
import YourNames from "@/components/today/YourNames";
import { actOn, ago, briefCost, briefSymbols, gist, ideaChatContext, writtenLabel } from "@/components/today/brief";
import { upgradeForBrief, useBrief } from "@/components/today/useBrief";
import { useNow } from "@/components/today/useNow";
import { useEvent } from "@/components/watchlist/useEvent";
import { useUnfollow } from "@/components/watchlist/useUnfollow";
import s from "@/components/today/Today.module.css";

const icon = (e: Error | ApiError | null) => (e instanceof ApiError && e.code === "offline" ? <WifiOff /> : <CircleAlert />);

function writingLine(n: number, hasHeadline: boolean): string {
  if (n > 0) return `Writing idea ${n}`;
  return hasHeadline ? "Picking today’s ideas" : "Reading the news and the markets";
}

/**
 * Today: the brief as a page you can take in at a glance. The day in one line,
 * the market in a row of cards, the ideas, then the names you follow and the
 * headlines. /news is the full headline list under the same tab.
 */
export default function TodayScreen({ active }: { active: boolean }) {
  const app = useApp();
  const news = app.route.sub === "news";
  // Mount a view the first time it's shown, then keep it. Adjusting state
  // during render (not in an effect) avoids painting an empty frame.
  const [seen, setSeen] = useState({ brief: !news, news });
  if (news ? !seen.news : !seen.brief) setSeen((v) => ({ ...v, [news ? "news" : "brief"]: true }));

  return (
    <>
      {seen.brief && <div hidden={news} className={news ? undefined : "page"}><Brief active={active && !news} /></div>}
      {seen.news && <div hidden={!news} className={news ? "page" : undefined}><Headlines active={active && news} /></div>}
    </>
  );
}

function Headlines({ active }: { active: boolean }) {
  const app = useApp();
  const now = useNow();
  const [updated, setUpdated] = useState<string | null>(null);
  const rel = ago(updated, now);
  return (
    <>
      <div>
        <Button size="sm" variant="ghost" className={s.back} icon={<ArrowLeft />} onClick={() => app.navigate(paths.today())}>Today</Button>
        <PageHeader title="Headlines" subtitle={`Rewritten in brief and credited to each outlet.${rel ? ` Updated ${rel}.` : ""}`} />
      </div>
      <HeadlinesPane active={active} onUpdated={setUpdated} />
    </>
  );
}

function Brief({ active }: { active: boolean }) {
  const app = useApp();
  const now = useNow();
  const b = useBrief(active);
  const market = useMarket();
  const { shown, saved, generating, hasBrief, house } = b;

  // ---- prices for everything on the page, in one request -------------------
  const symbols = useMemo(() => [...briefSymbols(saved), ...app.watchlist.map((w) => w.symbol)], [saved, app.watchlist]);
  const prices = useSeries(symbols);
  useEffect(() => { if (active) refreshSeries(symbols); }, [active, symbols]);

  // ---- which idea is open ---------------------------------------------------
  const [selected, setSelected] = useState<string | null>(null);
  const select = useCallback((id: string | null) => {
    if (id) track("action", "idea-open", id.slice(0, 80));
    setSelected(id);
  }, []);

  // ---- actions --------------------------------------------------------------
  const unfollow = useUnfollow();
  const trackIdea = useEvent(async (o: Idea) => {
    const sym = actOn(o);
    if (app.isTracked(sym, o.cls)) await unfollow(sym, o.cls, o.name || sym);
    else await app.trackSymbol(sym, mapClass(o.cls));
  });
  const shareIdea = useCallback(async (o: Idea) => {
    const sym = actOn(o).toUpperCase();
    track("action", "share", sym);
    const sheet = typeof navigator !== "undefined" && typeof navigator.share === "function";
    const ok = await share({ title: `${o.name || sym} on Bacon`, text: `${o.name || sym}: ${gist(o)}`, url: `${window.location.origin}${paths.analyze(sym)}` });
    // With no share sheet the helper copies the link instead; say so.
    if (ok && !sheet) toast("Link copied");
  }, []);
  const actions: IdeaActions = useMemo(() => ({
    onOpen: (o) => { setSelected(null); app.openName(o.symbol ?? actOn(o), o.cls); },
    onTrack: (o) => void trackIdea(o),
    onAsk: (o) => app.openChat(ideaChatContext(o)),
    onShare: (o) => void shareIdea(o),
    isTracked: (o) => app.isTracked(actOn(o), o.cls),
  }), [app, trackIdea, shareIdea]);

  const firstRun = !generating && !b.loading && !b.loadError && !hasBrief;
  const clock = market.data?.clock ?? null;
  // Things you can actually look at and follow first; loose themes after them.
  const items = useMemo(() => {
    const all = shown?.items ?? [];
    return generating ? all : [...all.filter((o) => o.symbol), ...all.filter((o) => !o.symbol)];
  }, [shown, generating]);

  // A new brief spends one of the month's and replaces the one on screen, so an
  // unlabelled icon asks first. With none left there is nothing to agree to.
  const [asking, setAsking] = useState(false);
  const cost = briefCost(b.left);
  const refresh = !b.canBuild ? (
    <Button size="sm" variant="secondary" icon={<Lock />} onClick={upgradeForBrief}>Make it yours</Button>
  ) : house ? undefined : (
    <IconButton label={generating ? "Writing a new brief" : "Write a new brief"} disabled={generating} onClick={() => (b.left === 0 ? b.outOfBriefs() : setAsking(true))}>
      <RefreshCw />
    </IconButton>
  );

  return (
    <>
      <div className={s.top}>
        {firstRun
          ? <ExampleTop cost={cost} onBuild={() => void b.generate("from-sample")} />
          : (
            <Hero
              brief={shown} market={market.data} now={now}
              writing={generating ? writingLine(items.length, !!shown?.headline) : null} loading={b.loading && !generating}
              note={!house || !hasBrief || generating ? null : !app.me ? "This is the shared brief, the same for everyone." : b.canBuild ? (
                <div className={s.own}>
                  <p>This is the shared brief, the same for everyone. Yours is written around what you follow.</p>
                  <Button variant="primary" onClick={() => void b.generate("from-shared")}>Write my own</Button>
                  <p>Takes about a minute. {cost}</p>
                </div>
              ) : (
                <>Everyone on the free plan gets this brief. <button type="button" onClick={upgradeForBrief}>Get your own</button></>
              )}
              onIdea={(o) => select(o.id)}
              onName={(sym, cls) => app.openName(sym, cls)}
            />
          )}
        {market.error && !market.data && !market.loading ? (
          <Callout icon={icon(market.error)}>
            <strong>Couldn’t load the markets.</strong>
            <div className={s.calloutActions}><Button size="sm" onClick={() => void market.refresh()}>Try again</Button></div>
          </Callout>
        ) : <MarketStrip data={market.data} loading={market.loading} onOpen={(sym) => app.openName(sym)} />}
      </div>

      {b.loadError && (
        <Callout tone="neg" icon={icon(b.loadError)}>
          <strong>Couldn’t load today’s brief.</strong> {b.loadError.message}
          <div className={s.calloutActions}><Button size="sm" onClick={() => void b.refresh()}>Try again</Button></div>
        </Callout>
      )}
      {b.genError && !generating && (
        <Callout tone="neg" icon={icon(b.genError)}>
          <strong>Couldn’t write the brief.</strong> {b.genError.message}
          <div className={s.calloutActions}><Button size="sm" onClick={() => void b.generate()}>Try again</Button></div>
        </Callout>
      )}

      <div className={s.cols}>
        <div className={s.main}>
          {firstRun && <ExampleIdeas />}
          {(items.length > 0 || generating || b.loading) && (
            <Section title={generating || b.loading ? "Ideas" : `${items.length} ${items.length === 1 ? "idea" : "ideas"}${writtenLabel(shown, now) ? "" : " today"}`} action={b.loading ? undefined : refresh}>
              <Ideas items={items} get={prices.get} clock={clock} selected={selected} onSelect={select} actions={actions} writing={generating || b.loading} />
            </Section>
          )}
          {hasBrief && !generating && !house && <PickThemes />}
          {hasBrief && !generating && (
            <p className={s.foot}>{saved!.caveat || "Research, not investment advice."} Prices are daily closes; crypto is live.</p>
          )}
        </div>
        <aside className={s.rail}>
          {app.watchlistLoaded && app.watchlistError ? (
            <Section title="Following">
              <Callout icon={<CircleAlert />}>
                <strong>Couldn’t load the names you follow.</strong>
                <div className={s.calloutActions}><Button size="sm" onClick={() => void app.refreshWatchlist()}>Try again</Button></div>
              </Callout>
            </Section>
          ) : <YourNames get={prices.get} />}
          <HeadlinesPeek />
        </aside>
      </div>

      <Sheet
        open={asking} onClose={() => setAsking(false)} title="Write a new brief?"
        footer={(
          <div className={s.pair}>
            <Button onClick={() => setAsking(false)}>Not now</Button>
            <Button variant="primary" onClick={() => { setAsking(false); void b.generate(); }}>Write it</Button>
          </div>
        )}
      >
        <p className={s.ask}>Bacon reads the latest news and prices and writes a new brief. It replaces the one you have now and takes about a minute. {cost}</p>
      </Sheet>
    </>
  );
}
