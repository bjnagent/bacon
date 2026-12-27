"use client";

// Prices for the UI, shared by every screen.
//
// Any component can ask for the symbols it shows; requests made in the same
// tick are merged into one /api/series call, and each symbol is kept for a few
// minutes so moving between Today, the watchlist and a name page never refetches
// or flickers. A symbol the server can't price is remembered as "no price" for
// the same window — the row simply renders without one, never with a guess.

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { cachedJson } from "@/lib/clientCache";
import { apiFetch, useApi } from "./api";
import { STALE_MS, onRefreshStale } from "./stale";
import type { MarketResponse, PriceSeries, SeriesResponse } from "@/lib/marketTypes";

const TTL_MS = 5 * 60_000;
/** A live (crypto) price is only worth showing as live for about this long. */
const LIVE_TTL_MS = 60_000;
/** A failed batch may be retried sooner than a real answer expires. */
const RETRY_MS = 30_000;
const MAX_PER_CALL = 30;
const DAYS = 130;

interface Entry { at: number; data: PriceSeries | null; failed?: boolean }

const store = new Map<string, Entry>();
const inflight = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let queue = new Set<string>();
let scheduled = false;

const norm = (s: string) => s.trim().toUpperCase();
const emit = () => { version++; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

function fresh(e: Entry | undefined): boolean {
  if (!e) return false;
  const ttl = e.failed ? RETRY_MS : e.data?.live ? LIVE_TTL_MS : TTL_MS;
  return Date.now() - e.at < ttl;
}

async function flush() {
  scheduled = false;
  const all = [...queue];
  queue = new Set();
  for (let i = 0; i < all.length; i += MAX_PER_CALL) {
    const batch = all.slice(i, i + MAX_PER_CALL);
    batch.forEach((s) => inflight.add(s));
    void apiFetch<SeriesResponse>(`/api/series?symbols=${encodeURIComponent(batch.join(","))}&days=${DAYS}`)
      .then((d) => {
        const got = d.series ?? {};
        for (const s of batch) store.set(s, { at: Date.now(), data: got[s] ?? null });
      })
      // Offline or a server error: keep whatever we last had, and try again soon.
      .catch(() => { for (const s of batch) store.set(s, { at: Date.now(), data: store.get(s)?.data ?? null, failed: true }); })
      .finally(() => { batch.forEach((s) => inflight.delete(s)); emit(); });
  }
}

function request(symbols: string[]) {
  for (const s of symbols) if (!fresh(store.get(s)) && !inflight.has(s)) queue.add(s);
  if (queue.size && !scheduled) { scheduled = true; queueMicrotask(() => void flush()); }
}

export interface SeriesView {
  /** The series for a symbol, or null while loading / when it has no price. */
  get: (symbol: string | null | undefined) => PriceSeries | null;
  /** True until every requested symbol has an answer (price or "none"). */
  loading: boolean;
}

/** Subscribe to prices for a set of symbols. Nulls are ignored; order is irrelevant. */
export function useSeries(symbols: (string | null | undefined)[]): SeriesView {
  const key = [...new Set(symbols.filter((s): s is string => !!s && !!s.trim()).map(norm))].sort().join(",");
  const v = useSyncExternalStore(subscribe, () => version, () => 0);
  useEffect(() => {
    if (!key) return;
    const want = key.split(",");
    request(want);
    return onRefreshStale(() => request(want.filter((s) => Date.now() - (store.get(s)?.at ?? 0) > STALE_MS)));
  }, [key]);
  return useMemo(() => {
    void v; // recompute when the store changes
    const want = key ? key.split(",") : [];
    return {
      get: (s) => (s ? store.get(norm(s))?.data ?? null : null),
      loading: want.some((s) => !store.has(s)),
    };
  }, [key, v]);
}

/** Re-read these symbols if they've gone stale (a screen coming back into view). */
export function refreshSeries(symbols: (string | null | undefined)[]): void {
  request([...new Set(symbols.filter((s): s is string => !!s).map(norm))]);
}

/** The market clock and tape. It says "open now" and "live", so it is read again while the app stays open. */
export function useMarket() {
  const market = useApi<MarketResponse>("/api/market", TTL_MS);
  const { setData } = market;
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      cachedJson<Partial<MarketResponse>>("/api/market", TTL_MS).then((d) => { if (d.tape) setData(d as MarketResponse); }).catch(() => {});
    }, STALE_MS);
    return () => clearInterval(id);
  }, [setData]);
  return market;
}

/** Test seam. */
export function __resetSeriesStore() { store.clear(); inflight.clear(); queue.clear(); scheduled = false; version = 0; }
