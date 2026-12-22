"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Button, PageHeader, Segmented } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { ago } from "@/components/today/brief";
import { useNow } from "@/components/today/useNow";
import { useMarket, useSeries } from "@/lib/client/market";
import { paths } from "@/lib/client/routes";
import NamesPane from "@/components/watchlist/NamesPane";
import PropertyPane from "@/components/watchlist/PropertyPane";
import { headerLine, isStale, newestCheck, priceKey, type NameRow } from "@/components/watchlist/logic";
import s from "@/components/watchlist/Watchlist.module.css";

type Sub = "names" | "property";

/**
 * The Watchlist tab: the names you track, as a price table, and the SG/AU
 * property tracker. Both panes stay mounted once visited so switching between
 * them never refetches; coming back after a few minutes refreshes quietly.
 */
export default function WatchlistScreen({ active }: { active: boolean }) {
  const app = useApp();
  const now = useNow();
  const clock = useMarket().data?.clock ?? null;
  const sub: Sub = app.route.tab === "watchlist" && app.route.sub === "property" ? "property" : "names";

  const [visited, setVisited] = useState<Record<Sub, boolean>>({ names: sub === "names", property: sub === "property" });
  if (!visited[sub]) setVisited((v) => ({ ...v, [sub]: true })); // adjust-during-render: mount a pane on first visit

  const [adding, setAdding] = useState<Sub | null>(null);
  const add = useCallback((what: Sub) => setAdding(what), []);
  const closeAdd = useCallback(() => setAdding(null), []);
  // A check run in this visit is newer than anything the shell's list knows.
  const [checkedAt, setCheckedAt] = useState<string | null>(null);

  // Bumped when the tab becomes active with data older than STALE_MS; panes
  // watch it and refetch in the background.
  const [nonce, setNonce] = useState(0);
  const lastLoad = useRef(0);
  useEffect(() => {
    if (!active) return;
    const at = Date.now();
    if (lastLoad.current === 0) { lastLoad.current = at; return; } // first show: panes are loading already
    if (!isStale(lastLoad.current, at)) return;
    lastLoad.current = at;
    setNonce((n) => n + 1);
  }, [active]);

  const names = app.watchlist as NameRow[];
  // The same shared store the table reads, so this asks for nothing extra.
  const keys = names.map((r) => priceKey(r.symbol, r.asset_class));
  const prices = useSeries(keys);
  const noPrices = !prices.loading && keys.length > 0 && keys.every((k) => !prices.get(k));
  const newest = newestCheck([...names, { last_scan_at: names.length ? checkedAt : null }]);
  const subtitle = sub === "property"
    ? "Singapore and Australia, from official indices published each quarter."
    : headerLine({ loaded: app.watchlistLoaded, failed: app.watchlistError, count: names.length, clock, checked: ago(newest, now), noPrices });
  const showAdd = sub === "names" || app.can("property");

  return (
    <div className="page">
      <PageHeader
        title="Watchlist"
        subtitle={subtitle}
        actions={showAdd ? <Button variant="primary" icon={<Plus />} onClick={() => setAdding(sub)}>{sub === "property" ? "Add a property" : "Add a name"}</Button> : undefined}
      />

      <div className={s.frame}>
        <Segmented<Sub>
          label="Watchlist view" value={sub}
          onChange={(v) => app.navigate(v === "property" ? paths.property() : paths.watchlist())}
          options={[{ value: "names", label: "Names" }, { value: "property", label: "Property" }]}
        />
        {visited.names && (
          <div hidden={sub !== "names"}>
            <NamesPane active={active && sub === "names"} addOpen={adding === "names"} onAdd={() => add("names")} onAddClose={closeAdd} onChecked={setCheckedAt} refreshNonce={nonce} />
          </div>
        )}
        {visited.property && (
          <div hidden={sub !== "property"}>
            <PropertyPane addOpen={adding === "property"} onAdd={() => add("property")} onAddClose={closeAdd} refreshNonce={nonce} />
          </div>
        )}
      </div>

      <p className="t-caption">Research, not investment advice.</p>
    </div>
  );
}
