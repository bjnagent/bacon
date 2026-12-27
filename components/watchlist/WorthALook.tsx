"use client";

import { useMemo, useState } from "react";
import { Bookmark, CircleAlert, Search } from "lucide-react";
import { AssetTile, Button, Callout, IconButton, Move, PriceText, Section, Sheet } from "@/components/ui";
import { PriceChart } from "@/components/charts/PriceChart";
import { useApp } from "@/components/app/AppContext";
import { apiFetch, ApiError, type ApiState } from "@/lib/client/api";
import { useSeries } from "@/lib/client/market";
import { openPaywall } from "@/lib/client/paywall";
import { paths } from "@/lib/client/routes";
import { companyName } from "@/lib/companies";
import { tickerTag } from "@/lib/displayName";
import { mapClass } from "@/lib/lenses";
import type { PriceSeries } from "@/lib/marketTypes";
import type { ScoutPickRow } from "@/lib/types";
import type { ScoutResult } from "@/lib/parsers";
import OutOfRefreshes from "./OutOfRefreshes";
import { useEvent } from "./useEvent";
import { useUnfollow } from "./useUnfollow";
import { lastMove, nameOf, parseMovePct, pickSymbol, plural, priceKey } from "./logic";
import s from "./Watchlist.module.css";

const SHOWN = 5;

/** One suggestion, whether last night's run found it or the member just asked. */
interface Pick {
  key: string;
  /** The key: what to track, open and price. */
  symbol: string;
  /** What to call it, and a second label when there is more to say. */
  title: string;
  label: string | null;
  cls: string;
  why: string;
  now: string;
  check: string;
  /** What put a big mover here: its measured move that night, and who measured it. */
  moved: { pct: number; source: string | null } | null;
}

function toPick(key: string, name: string, ticker: string, cls: string, why: string, now: string, check: string, moved: Pick["moved"] = null): Pick {
  const symbol = pickSymbol(ticker, name);
  const kind = mapClass(cls);
  // The desk writes the name out ("Cameco Corporation"); people say "Cameco".
  const said = name.trim() && name.trim().toUpperCase() !== symbol ? companyName(name.trim(), symbol) : "";
  const title = nameOf({ symbol, asset_class: kind, name: said.length <= 40 ? said : "" });
  const label = tickerTag(symbol, title) || null;
  return { key, symbol, title, label, cls: kind, why, now, check, moved };
}

function fromRow(p: ScoutPickRow): Pick {
  const pct = p.kind === "mover" ? parseMovePct(p.change_pct) : null;
  return toPick(p.id, p.name, p.symbol, p.asset_class, p.why, p.now_catalyst, p.check_text, pct == null ? null : { pct, source: p.data_source });
}

function FollowButton({ pick, small }: { pick: Pick; small?: boolean }) {
  const app = useApp();
  const unfollow = useUnfollow();
  const on = app.isTracked(pick.symbol, pick.cls);
  const toggle = () => void (on ? unfollow(pick.symbol, pick.cls, pick.title) : app.trackSymbol(pick.symbol, pick.cls));
  const label = `${on ? "Following" : "Follow"} ${pick.title}`;
  if (small) return <IconButton label={label} aria-pressed={on} active={on} onClick={toggle}><Bookmark /></IconButton>;
  return <Button variant="tonal" icon={<Bookmark fill={on ? "var(--yolk)" : "none"} />} aria-pressed={on} onClick={toggle}>{on ? "Following" : "Follow"}</Button>;
}

function PickRow({ pick, series, loading, onOpen }: { pick: Pick; series: PriceSeries | null; loading: boolean; onOpen: () => void }) {
  const move = series && lastMove(series);
  return (
    <div className={s.pick}>
      <div className={s.pickTile}><AssetTile symbol={pick.symbol} cls={pick.cls} name={pick.title} size={42} /></div>
      <div className={s.pickName}>
        <button type="button" className={s.pickSym} onClick={onOpen} aria-label={`Why ${pick.title} is here`}>{pick.title}</button>
        {pick.label && <span className={s.pickLabel}>{pick.label}</span>}
      </div>
      <p className={s.pickWhy}>{pick.why}</p>
      <div className={s.pickPrice}>
        {series ? <><PriceText series={series} /><Move value={move!.value} unit={move!.unit} /></> : !loading && <span className="t-3">No price</span>}
      </div>
      <div className={s.pickTrack}><FollowButton pick={pick} small /></div>
    </div>
  );
}

function PickSheet({ pick, series, onClose }: { pick: Pick; series: PriceSeries | null; onClose: () => void }) {
  const app = useApp();
  const move = series && lastMove(series);
  return (
    <Sheet
      open onClose={onClose} title={pick.label ? `${pick.title}, ${pick.label}` : pick.title} initialFocus="sheet"
      footer={
        <div className={s.pair}>
          <FollowButton pick={pick} />
          <Button variant="primary" onClick={() => { onClose(); app.openName(pick.symbol, pick.cls); }}>See more</Button>
        </div>
      }
    >
      <div className={s.sheet}>
        {series && <p className={s.quote}><PriceText series={series} /><Move value={move!.value} unit={move!.unit} /></p>}
        {series && <PriceChart series={series} height={190} />}
        <dl className={s.facts}>
          <dt>Why it’s here</dt>
          <dd>
            {pick.why}
            {pick.moved && <span className={s.fine}>One of the biggest moves when Bacon looked: <Move value={pick.moved.pct} />{pick.moved.source && `, measured by ${pick.moved.source}`}.</span>}
          </dd>
          {pick.now && <><dt>Why now</dt><dd>{pick.now}</dd></>}
          {pick.check && <><dt>What to check</dt><dd>{pick.check}</dd></>}
        </dl>
      </div>
    </Sheet>
  );
}

/**
 * Names the member doesn't track yet: last night's big movers and the ones that
 * fit their themes, plus a search they can run now. Asking is part of plans
 * with a personal brief and costs one refresh.
 */
export default function WorthALook({ picksApi, nightlyOn, themes }: {
  picksApi: ApiState<{ picks?: ScoutPickRow[] }>;
  nightlyOn: boolean | null;
  themes: string[];
}) {
  const app = useApp();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const close = useEvent(() => setOpenKey(null));
  const [all, setAll] = useState(false);
  const [found, setFound] = useState<ScoutResult | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const included = app.can("personal_brief");
  const left = app.remaining("update");
  // What was just asked for goes first; a name found twice shows once.
  const picks = useMemo(() => {
    const asked = (found?.picks ?? []).map((p, i) => toPick(`asked-${i}`, p.name || p.ticker, p.ticker, p.cls, p.why, p.now, p.check));
    const nightly = (picksApi.data?.picks ?? []).map(fromRow);
    const seen = new Set<string>();
    return [...asked, ...nightly].filter((p) => p.symbol && !seen.has(p.symbol.toUpperCase()) && seen.add(p.symbol.toUpperCase()));
  }, [found, picksApi.data]);
  const shown = all ? picks : picks.slice(0, Math.max(SHOWN, found?.picks.length ?? 0));
  const prices = useSeries(shown.map((p) => priceKey(p.symbol, p.cls)));
  const seriesOf = (p: Pick) => prices.get(priceKey(p.symbol, p.cls));
  const open = picks.find((p) => p.key === openKey);

  const look = async () => {
    if (looking) return;
    setLooking(true); setError(null);
    try {
      const r = await apiFetch<{ result?: ScoutResult }>("/api/scout", { body: { themes } });
      if (r.result?.picks.length) setFound(r.result);
      else setError("Nothing stood out this time. Try again later in the day.");
      void app.refreshMe();
    } catch (err) {
      // A 402 has already opened the paywall; say nothing more about it here.
      if (!(err instanceof ApiError && err.isUpgrade)) setError(err instanceof Error ? err.message : "That didn’t work. Try again.");
    } finally { setLooking(false); }
  };

  const loading = picksApi.loading && !picksApi.data;
  const failed = !!picksApi.error && !picksApi.data;

  return (
    <Section title="Worth a look" sub={found ? "What Bacon just found, then last night’s" : picks.length ? "Big movers, and names that fit your themes" : undefined}>
      {loading ? (
        <div className={s.picks} aria-hidden="true">
          {[0, 1, 2].map((i) => <div key={i} className={s.pick}><div className={s.pickName}><span className={`ui-skel ${s.bar}`} style={{ width: 90 }} /></div><p className={s.pickWhy}><span className={`ui-skel ${s.bar}`} style={{ width: "72%" }} /></p></div>)}
        </div>
      ) : failed ? (
        <Callout tone="neg" icon={<CircleAlert />}>
          <strong>Couldn’t load these.</strong> {picksApi.error?.message}
          <div className={s.calloutActions}><Button size="sm" onClick={() => void picksApi.refresh()}>Try again</Button></div>
        </Callout>
      ) : picks.length > 0 ? (
        <div>
          <div className={s.picks}>
            {shown.map((p) => <PickRow key={p.key} pick={p} series={seriesOf(p)} loading={prices.loading} onOpen={() => setOpenKey(p.key)} />)}
          </div>
          {shown.length < picks.length && <button type="button" className={`section-action ${s.more}`} onClick={() => setAll(true)}>Show {picks.length - shown.length} more</button>}
        </div>
      ) : (
        <p className={s.sentence}>
          {!included ? (
            <>Pro looks for big movers and names that fit your themes, every night and whenever you ask. <button type="button" className={s.inline} onClick={() => openPaywall({ reason: "feature", feature: "personal_brief", suggested: "pro" })}>See what Pro adds</button></>
          ) : nightlyOn === false ? (
            <>Your nightly run is off, so nothing is collected here. <button type="button" className={s.inline} onClick={() => app.navigate(paths.account("brief"))}>Turn it on in Account</button></>
          ) : (
            "Nothing yet. Tonight’s run looks for big movers and names that fit your themes."
          )}
        </p>
      )}

      {found?.caveat && <p className={s.fine}>{found.caveat}</p>}
      {error && !looking && <p className={s.sentence} role="alert">{error}</p>}
      {included && !failed && (left === 0 ? <OutOfRefreshes /> : (
        <div className={s.spend}>
          <Button size="sm" variant="tonal" icon={<Search />} loading={looking} onClick={() => void look()}>
            {looking ? "Looking" : "Find more"}
          </Button>
          {looking && <span role="status">Searching {themes.length ? `across ${plural(themes.length, "theme")}` : "the market"}. This takes about half a minute.</span>}
        </div>
      ))}

      {open && <PickSheet pick={open} series={seriesOf(open)} onClose={close} />}
    </Section>
  );
}
