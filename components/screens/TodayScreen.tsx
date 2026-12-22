"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, CircleAlert, Lock, RefreshCw, WifiOff } from "lucide-react";
import { Button, Callout, PageHeader, Section, Skeleton, toast } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { ApiError, useApi } from "@/lib/client/api";
import { refreshSeries, useMarket, useSeries } from "@/lib/client/market";
import { paths } from "@/lib/client/routes";
import { invalidate } from "@/lib/clientCache";
import { mapClass } from "@/lib/lenses";
import { share } from "@/lib/native";
import { track } from "@/lib/track";
import type { Idea } from "@/lib/marketTypes";
import ActivationCard, { type ActivationState } from "@/components/today/ActivationCard";
import DataCheck from "@/components/today/DataCheck";
import ExampleBrief from "@/components/today/ExampleBrief";
import HeadlinesPane from "@/components/today/HeadlinesPane";
import HeadlinesPeek from "@/components/today/HeadlinesPeek";
import Ideas, { type IdeaActions } from "@/components/today/Ideas";
import Lead from "@/components/today/Lead";
import Tape from "@/components/today/Tape";
import YourNames from "@/components/today/YourNames";
import { actOn, ago, briefSymbols, ideaChatContext, localDateLabel } from "@/components/today/brief";
import { upgradeForBrief, useBrief } from "@/components/today/useBrief";
import { useNow } from "@/components/today/useNow";
import s from "@/components/today/Today.module.css";

const icon = (e: Error | ApiError | null) => (e instanceof ApiError && e.code === "offline" ? <WifiOff /> : <CircleAlert />);

function writingLine(n: number, hasHeadline: boolean): string {
  if (n > 0) return `Writing idea ${n}`;
  return hasHeadline ? "Weighing where the signals agree" : "Reading the movers, filings and macro data";
}

/**
 * Today: the brief as a page you can read in a minute. The market, the day's
 * read with what changed since you were last here, the ideas, then your own
 * names and the headlines. /news is the full headline list under the same tab.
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

  // ---- first-run checklist --------------------------------------------------
  const [ticks, setTicks] = useState<Partial<ActivationState>>({});
  const activationApi = useApi<ActivationState>(hasBrief && !house ? "/api/activation" : null, 60_000);
  const activation = activationApi.data && typeof activationApi.data.swept === "boolean" ? { ...activationApi.data, ...ticks } : null;

  // ---- actions --------------------------------------------------------------
  const trackIdea = useCallback(async (sym: string, cls: string) => {
    if (app.isTracked(sym, cls)) { app.navigate(paths.watchlist()); return; }
    if (await app.trackSymbol(sym, mapClass(cls))) setTicks((p) => ({ ...p, tracked: true }));
  }, [app]);
  const shareIdea = useCallback(async (o: Idea) => {
    const sym = actOn(o).toUpperCase();
    track("action", "share", sym);
    const sheet = typeof navigator !== "undefined" && typeof navigator.share === "function";
    const ok = await share({ title: `${o.name || sym} on Bacon`, text: `${o.name || sym}: ${o.verb}, ${o.hook}`, url: `${window.location.origin}${paths.analyze(sym)}` });
    // With no share sheet the helper copies the link instead; say so.
    if (ok && !sheet) toast("Link copied");
  }, []);
  const actions: IdeaActions = useMemo(() => ({
    onOpen: (o) => { setSelected(null); app.openName(o.symbol ?? actOn(o), o.cls); },
    onTrack: (o) => void trackIdea(actOn(o), o.cls),
    onAsk: (o) => app.openChat(ideaChatContext(o)),
    onShare: (o) => void shareIdea(o),
    isTracked: (o) => app.isTracked(actOn(o), o.cls),
  }), [app, trackIdea, shareIdea]);

  const top = saved?.items[0];
  const firstRun = !generating && !b.loading && !b.loadError && !hasBrief;
  const clock = market.data?.clock ?? null;
  const items = shown?.items ?? [];

  const refresh = b.canBuild ? (
    <Button size="sm" variant="tonal" icon={<RefreshCw />} loading={generating} onClick={() => void b.generate()} title={b.left != null ? `${b.left} left this month` : undefined}>
      {generating ? "Writing" : "Refresh"}
    </Button>
  ) : (
    <Button size="sm" variant="tonal" icon={<Lock />} onClick={upgradeForBrief}>Make it yours</Button>
  );

  return (
    <>
      <div className={s.top}>
        <Tape data={market.data} loading={market.loading} onOpen={(sym) => app.openName(sym)} />
        {!firstRun && !b.loadError && (
          <Lead
            brief={shown} date={now ? localDateLabel(now) : ""} now={now} names={app.watchlist} get={prices.get}
            writing={generating ? writingLine(items.length, !!shown?.headline) : b.loading ? "Getting this morning’s brief" : null}
            note={house && hasBrief && !generating ? (
              <>This is the house brief, the same for every free member. <button type="button" onClick={upgradeForBrief}>Get one built around your names</button></>
            ) : null}
            onIdea={(o) => select(o.id)}
            onName={(sym, cls) => app.openName(sym, cls)}
          />
        )}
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

      {b.loading && <div className={s.skel} aria-hidden="true">{[0, 1, 2, 3].map((i) => <div key={i}><Skeleton lines={2} /></div>)}</div>}
      {firstRun && <ExampleBrief onBuild={() => void b.generate("from-sample")} />}

      {(items.length > 0 || generating) && (
        <Section
          title="Ideas"
          sub={items.length ? "Ranked by how many signals agree. Moves are since each was flagged." : undefined}
          action={refresh}
        >
          <Ideas
            items={items} get={prices.get} clock={clock} selected={selected} onSelect={select}
            actions={actions} writing={generating}
            below={<YourNames get={prices.get} />}
          />
        </Section>
      )}

      {!b.loading && !items.length && !generating && <YourNames get={prices.get} />}
      {!b.loading && <HeadlinesPeek />}

      {hasBrief && !generating && !house && activation && (
        <ActivationCard
          state={activation}
          firstIdea={top ? { sym: actOn(top), cls: mapClass(top.cls) } : null}
          onSweep={() => void b.generate()}
          onTrack={(sym, cls) => void trackIdea(sym, cls)}
          onAnalyze={(t) => { invalidate("/api/activation"); setTicks((p) => ({ ...p, analyzed: true })); app.openAnalyze({ ...t, run: true }); }}
        />
      )}

      {hasBrief && !generating && (
        <footer className={s.foot}>
          <DataCheck items={saved!.items} />
          <p>{saved!.caveat || "Research, not investment advice."} Stock, currency and commodity prices are daily closes; crypto is live.</p>
        </footer>
      )}
    </>
  );
}
