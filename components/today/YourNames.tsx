"use client";

import { Plus } from "lucide-react";
import { Button, Move, PriceText, Section } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { useApp } from "@/components/app/AppContext";
import { paths } from "@/lib/client/routes";
import { shortName } from "@/lib/displayName";
import type { PriceSeries } from "@/lib/marketTypes";
import s from "./Rail.module.css";

const SHOWN = 6;

/** The names you track, biggest move first: the second thing people check. */
export default function YourNames({ get }: { get: (symbol: string | null) => PriceSeries | null }) {
  const app = useApp();
  if (!app.watchlistLoaded || app.watchlistError) return null;
  const rows = [...app.watchlist]
    .map((w) => ({ w, series: get(w.symbol) }))
    .sort((a, b) => Math.abs(b.series?.changePct ?? -1) - Math.abs(a.series?.changePct ?? -1))
    .slice(0, SHOWN);

  return (
    <Section
      title="Your names"
      action={rows.length ? <button type="button" className="section-action" onClick={() => app.navigate(paths.watchlist())}>All {app.watchlist.length}</button> : undefined}
    >
      {rows.length ? (
        <div className={s.rows}>
          {rows.map(({ w, series }) => (
            <button key={w.id} type="button" className={s.name} onClick={() => app.openName(w.symbol, w.asset_class)}>
              <span className={s.sym}>{shortName(w.symbol, w.asset_class)}</span>
              {series ? <Sparkline points={series.points} width={84} height={28} /> : <span />}
              <span className={s.num}>{series ? <PriceText series={series} /> : null}</span>
              <span className={s.mv}>{series ? <Move value={series.changePct} /> : <span className="t-3">No price</span>}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className={s.empty}>
          <p>Track a few names and they show up here every morning, biggest move first.</p>
          <Button size="sm" icon={<Plus />} onClick={() => app.navigate(paths.watchlist())}>Add names</Button>
        </div>
      )}
    </Section>
  );
}
