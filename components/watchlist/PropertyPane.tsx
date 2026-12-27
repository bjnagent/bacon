"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CircleAlert, Plus, WifiOff } from "lucide-react";
import { AssetTile, Button, Callout, EmptyState, Move, Section, toast } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { useApp } from "@/components/app/AppContext";
import { useMedia } from "@/components/analyze/useMedia";
import { ago } from "@/components/today/brief";
import { useNow } from "@/components/today/useNow";
import { apiStream, ApiError, useApi } from "@/lib/client/api";
import { invalidate } from "@/lib/clientCache";
import { openPaywall } from "@/lib/client/paywall";
import { TableSkeleton, WIDE } from "./NamesList";
import { AddPropertySheet, HoldingSheet, OutlookSheet } from "./PropertySheets";
import {
  commonQuarter, marketLevel, marketName, marketTitle, money, outlookStance, quarterLabel, toOutlook,
  type Holding, type Market, type Outlook, type PropertyData,
} from "./propertyLogic";
import { useEvent } from "./useEvent";
import t from "./Table.module.css";
import s from "./Watchlist.module.css";

function LockedProperty() {
  return (
    <EmptyState
      title="Follow your home against its market"
      body={
        <span className={s.points}>
          <span><strong>Official price indices</strong> for Singapore (HDB resale and private) and Australia (Sydney, Melbourne and Brisbane).</span>
          <span><strong>Your property since you bought it,</strong> scaled by its market’s index. Always labelled an estimate, never an appraisal.</span>
          <span><strong>Bacon’s outlook for each market:</strong> policy, rates, supply and rents, and what would prove it wrong.</span>
        </span>
      }
      actions={<Button variant="primary" onClick={() => openPaywall({ reason: "feature", feature: "property", suggested: "pro" })}>See what Pro adds</Button>}
    />
  );
}

/** The index over its last twelve quarters, ending at the latest one published. */
function IndexLine({ market, wide }: { market: Market | undefined; wide: boolean }) {
  const values = market?.stats?.spark ?? [];
  return <Sparkline points={values} days={values.length} width={wide ? 116 : 48} height={wide ? 36 : 30} />;
}

function HoldingRow({ h, market, wide, onOpen }: { h: Holding; market: Market | undefined; wide: boolean; onOpen: () => void }) {
  const v = h.valuation;
  const quarter = v && quarterLabel(v.asOfDate);
  return (
    <div className={t.row} data-menu="false" role="row">
      <div className={t.tile} role="cell"><AssetTile symbol={h.market_key} cls="Property" size={46} /></div>
      <div className={t.name} role="cell">
        <button type="button" className={t.sym} onClick={onOpen}>{h.label}</button>
        <span className={t.label}>{market ? marketTitle(market.label) : h.market_key}</span>
      </div>
      <div className={t.spark} role="cell"><IndexLine market={market} wide={wide} /></div>
      <div className={t.price} role="cell">{v ? <span className="t-num">{money(v.value, market?.currency ?? "")}</span> : <span className={t.quiet}>No estimate</span>}</div>
      <div className={t.move} role="cell">{v && <Move value={v.deltaPct} />}</div>
      <div className={t.read} role="cell">
        <span className={t.text}>{v ? `${quarter} index` : market?.stats ? "Bought before this index starts" : "No index for this market right now"}</span>
      </div>
    </div>
  );
}

function MarketRow({ m, outlook, busy, quarterShown, quiet, wide, onOpen }: {
  m: Market; outlook: Outlook | null; busy: boolean; quarterShown: boolean;
  /** No market has a level and the page has said so once: don't repeat it on every row. */
  quiet: boolean;
  wide: boolean; onOpen: () => void;
}) {
  const { place, kind } = marketName(m.label);
  const quarter = m.stats && !quarterShown ? quarterLabel(m.stats.latest.date) : null;
  return (
    <div className={t.row} data-menu="false" role="row">
      <div className={t.tile} role="cell"><AssetTile symbol={m.key} cls="Property" size={46} /></div>
      <div className={t.name} role="cell">
        <button type="button" className={t.sym} onClick={onOpen} aria-label={marketTitle(m.label)}>{place}</button>
        <span className={t.label}>{[kind && kind[0].toUpperCase() + kind.slice(1), quarter].filter(Boolean).join(", ")}</span>
      </div>
      <div className={t.spark} role="cell"><IndexLine market={m} wide={wide} /></div>
      <div className={t.price} role="cell">{m.stats ? <span className="t-num">{marketLevel(m)}</span> : !quiet && <span className={t.quiet}>No level</span>}</div>
      <div className={t.move} role="cell">{m.stats && <Move value={m.stats.yoyPct} />}</div>
      <div className={t.read} role="cell">
        {busy ? <span className={`${t.text} ${t.quiet}`} role="status">Writing the outlook</span>
          : outlook ? <><span className={t.lean}>{outlookStance(outlook)}</span><span className={t.text}>{outlook.read}</span></>
            : <span className={`${t.text} ${t.quiet}`}>Open for Bacon’s outlook</span>}
      </div>
    </div>
  );
}

/** Named for a screen reader; on screen the line above the table says what the figures are. */
function Head({ cols }: { cols: string[] }) {
  return <div className="sr-only" role="row">{cols.map((c) => <span key={c} role="columnheader">{c}</span>)}</div>;
}

/**
 * The SG/AU property tracker: the member's properties valued against real
 * market indices (index-implied estimates with their quarter, never
 * appraisals), the markets themselves, and a researched outlook per market.
 * Paid feature: a plan without it sees what it is and how to get it.
 */
export default function PropertyPane({ addOpen, onAdd, onAddClose, refreshNonce }: {
  addOpen: boolean;
  onAdd: () => void;
  onAddClose: () => void;
  refreshNonce: number;
}) {
  const app = useApp();
  const now = useNow();
  const wide = useMedia(WIDE);
  const locked = !app.can("property");
  const api = useApi<PropertyData>(locked ? null : "/api/property", 120_000);
  const [streamed, setStreamed] = useState<Record<string, Outlook>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [marketKey, setMarketKey] = useState<string | null>(null);
  const [holdingId, setHoldingId] = useState<string | null>(null);
  const closeMarket = useEvent(() => setMarketKey(null));
  const closeHolding = useEvent(() => setHoldingId(null));

  const firstNonce = useRef(refreshNonce);
  const { refresh } = api;
  useEffect(() => {
    if (refreshNonce === firstNonce.current || locked) return;
    void refresh();
  }, [refreshNonce, locked, refresh]);

  const markets = api.data?.markets ?? [];
  const portfolio = api.data?.portfolio ?? [];
  const saved = api.data?.outlooks ?? {};
  const outlookFor = (key: string): Outlook | null => streamed[key] ?? saved[key]?.body ?? null;
  const marketOf = (key: string) => markets.find((m) => m.key === key);

  const runOutlook = useCallback(async (key: string) => {
    if (busy) return;
    setBusy(key);
    try {
      const final = await apiStream("/api/property/outlook", { market: key }, (acc) => {
        const o = toOutlook(acc);
        if (o) setStreamed((prev) => ({ ...prev, [key]: o }));
      });
      if (!toOutlook(final)) throw new ApiError(502, { error: "The outlook came back empty. Try again." });
      invalidate("/api/property");
      toast("Outlook updated");
    } catch (err) {
      // Drop a half-written outlook rather than leave it looking finished.
      setStreamed((prev) => { const n = { ...prev }; delete n[key]; return n; });
      if (!(err instanceof ApiError && err.isUpgrade)) toast.error(err instanceof Error ? err.message : "Couldn’t write the outlook. Try again.");
    } finally {
      setBusy(null);
      void app.refreshMe();
    }
  }, [busy, app]);

  if (locked) return <LockedProperty />;

  if (api.error && !api.data) {
    const offline = api.error.code === "offline";
    return (
      <Callout tone={offline ? "neutral" : "neg"} icon={offline ? <WifiOff /> : <CircleAlert />}>
        <strong>{offline ? "You’re offline." : "Couldn’t load the property indices."}</strong> {offline ? "They’ll be here when you’re back." : api.error.message}
        <div className={s.calloutActions}><Button size="sm" onClick={() => void api.refresh()}>Try again</Button></div>
      </Callout>
    );
  }

  const loading = !api.data;
  const noData = markets.length > 0 && markets.every((m) => !m.stats);
  const quarter = commonQuarter(markets);
  const openMarket = marketKey ? marketOf(marketKey) : undefined;
  const openHolding = holdingId ? portfolio.find((h) => h.id === holdingId) : undefined;

  return (
    <div className={`${s.body} ${s.titled}`}>
      {noData && (
        <Callout tone="warn" icon={<CircleAlert />}>
          <strong>No index levels right now.</strong> The official sources didn’t answer, so there’s nothing to measure against yet. Check back later.
        </Callout>
      )}

      <Section title="Your properties">
        {loading ? <TableSkeleton rows={1} menu={false} /> : portfolio.length === 0 ? (
          <EmptyState
            title="Add your first property"
            body="Say what you paid and when. Bacon scales that by the official index for its market, so you can see roughly where it stands. It’s an estimate, not an appraisal."
            actions={<Button icon={<Plus />} onClick={onAdd}>Add a property</Button>}
          />
        ) : (
          <div>
            <div className={t.table} role="table" aria-label="Your properties">
              <Head cols={["Picture", "Property", "Index, 3 years", "Estimate", "Since bought", "Based on"]} />
              {portfolio.map((h) => <HoldingRow key={h.id} h={h} market={marketOf(h.market_key)} wide={wide} onOpen={() => setHoldingId(h.id)} />)}
            </div>
            <p className={s.listFoot}>
              Estimates scale what you paid by the market’s index since then. They know nothing about the home itself, renovations, the lease or the cost of selling.
            </p>
          </div>
        )}
      </Section>

      <Section title="Markets" sub={quarter ? `Levels are for ${quarter}, the latest quarter published. Moves are over a year.` : "Each index is published quarterly. Moves are over a year."}>
        {loading ? <TableSkeleton rows={4} menu={false} /> : (
          <div className={t.table} role="table" aria-label="Property markets">
            <Head cols={["Picture", "Market", "3 years", "Level", "Over a year", "Bacon’s read"]} />
            {markets.map((m) => (
              <MarketRow key={m.key} m={m} outlook={outlookFor(m.key)} busy={busy === m.key} quarterShown={!!quarter} quiet={noData} wide={wide} onOpen={() => setMarketKey(m.key)} />
            ))}
          </div>
        )}
      </Section>

      {openMarket && (
        <OutlookSheet
          market={openMarket}
          outlook={outlookFor(openMarket.key)}
          savedAt={streamed[openMarket.key] ? null : ago(saved[openMarket.key]?.created_at, now)}
          busy={busy === openMarket.key}
          otherBusy={!!busy && busy !== openMarket.key}
          onRefresh={() => void runOutlook(openMarket.key)}
          onClose={closeMarket}
        />
      )}
      {openHolding && (
        <HoldingSheet
          h={openHolding}
          market={marketOf(openHolding.market_key)}
          onClose={closeHolding}
          onRemoved={() => { setHoldingId(null); void api.refresh(); }}
        />
      )}
      <AddPropertySheet open={addOpen} markets={markets} onClose={onAddClose} onAdded={() => void api.refresh()} />
    </div>
  );
}
