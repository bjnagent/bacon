"use client";

import { ChevronRight, Plus } from "lucide-react";
import { AssetTile, Button, DayMove, PriceText, Section } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { useApp } from "@/components/app/AppContext";
import { paths } from "@/lib/client/routes";
import { nameOf } from "@/lib/displayName";
import type { PriceSeries } from "@/lib/marketTypes";
import s from "./Rail.module.css";

const SHOWN = 6;

/** The names you follow, biggest move first: the second thing people check. */
export default function YourNames({ get }: { get: (symbol: string | null) => PriceSeries | null }) {
  const app = useApp();
  if (!app.watchlistLoaded) {
    return (
      <Section title="Following">
        <div className={s.rows} aria-hidden="true">
          {[0, 1, 2, 3].map((i) => <div key={i} className={s.name}><span className={`ui-skel ${s.tile}`} /><span className={`ui-skel ${s.line}`} /></div>)}
        </div>
      </Section>
    );
  }
  if (app.watchlistError) return null;
  const rows = [...app.watchlist]
    .map((w) => ({ w, series: get(w.symbol) }))
    .sort((a, b) => Math.abs(b.series?.changePct ?? -1) - Math.abs(a.series?.changePct ?? -1))
    .slice(0, SHOWN);

  return (
    <Section
      title="Following"
      action={rows.length ? <button type="button" className="section-action" onClick={() => app.navigate(paths.watchlist())}>{app.watchlist.length > SHOWN ? `All ${app.watchlist.length}` : "See all"}<ChevronRight /></button> : undefined}
    >
      {rows.length ? (
        <div className={s.rows}>
          {rows.map(({ w, series }) => {
            const { title, tag } = nameOf(w.symbol, w.asset_class, w.name);
            return (
              <button key={w.id} type="button" className={s.name} onClick={() => app.openName(w.symbol, w.asset_class)}>
                <AssetTile symbol={w.symbol} cls={w.asset_class} name={title} size={42} />
                <span className={s.who}><span className={s.title}>{title}</span>{tag && <span className={s.tag}>{tag}</span>}</span>
                {series
                  ? <><Sparkline points={series.points} width={62} height={30} /><span className={s.num}><PriceText series={series} /><DayMove series={series} /></span></>
                  : <span className={s.none}>No price</span>}
              </button>
            );
          })}
        </div>
      ) : (
        <div className={s.empty}>
          <p>Follow a few companies and they show up here every morning, biggest move first.</p>
          <Button size="sm" variant="tonal" icon={<Plus />} onClick={() => app.navigate(paths.watchlist())}>Add some</Button>
        </div>
      )}
    </Section>
  );
}
