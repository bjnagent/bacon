"use client";

import { useEffect, useMemo, useState } from "react";
import { cachedJson } from "@/lib/clientCache";
import { matchCompanies, type Company, type LookupResponse } from "@/lib/companies";

const DAY_MS = 86_400_000;
const lookupUrl = (q: string) => `/api/lookup?q=${encodeURIComponent(q.trim().toLowerCase())}`;
const NONE: Company[] = [];

/**
 * Companies matching what's typed, asked for once typing pauses. Until the
 * answer lands, the last one is narrowed to the new text, so the list tightens
 * as you type instead of emptying and refilling.
 */
export function useCompanies(query: string, on = true): Company[] {
  const q = query.trim();
  const [found, setFound] = useState<{ q: string; matches: Company[] }>({ q: "", matches: NONE });
  useEffect(() => {
    if (!on || q.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      cachedJson<LookupResponse>(lookupUrl(q), DAY_MS)
        .then((d) => { if (live && Array.isArray(d?.matches)) setFound({ q, matches: d.matches }); })
        .catch(() => { /* offline: the typed text still opens */ });
    }, 160);
    return () => { live = false; clearTimeout(t); };
  }, [q, on]);
  return useMemo(() => (q.length < 2 ? NONE : found.q === q ? found.matches : matchCompanies(found.matches, q)), [q, found]);
}

/** The company behind a ticker, or null until known (and for anything that isn't a listed company). */
export function useCompanyName(symbol: string | null): string | null {
  const sym = symbol?.trim().toUpperCase().replace(/\./g, "-") ?? "";
  const [found, setFound] = useState<Company | null>(null);
  useEffect(() => {
    if (!sym) return;
    let live = true;
    cachedJson<LookupResponse>(lookupUrl(sym), DAY_MS)
      .then((d) => { if (live) setFound(d?.matches?.find((c) => c.symbol === sym) ?? null); })
      .catch(() => { /* the ticker is a fine heading */ });
    return () => { live = false; };
  }, [sym]);
  return found && found.symbol === sym ? found.name : null;
}
