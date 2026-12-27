"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { apiStream, ApiError, useApi } from "@/lib/client/api";
import { openPaywall } from "@/lib/client/paywall";
import { cachedJson, invalidate } from "@/lib/clientCache";
import { previewBrief } from "@/lib/briefView";
import { nextPlanFor } from "@/lib/plans";
import { track } from "@/lib/track";
import type { DailyBrief, DailyBriefResponse } from "@/lib/marketTypes";

/** Re-read the brief when Today comes back after this long (the nightly run may have landed). */
const STALE_MS = 10 * 60_000;

export const upgradeForBrief = () => openPaywall({ reason: "feature", feature: "personal_brief", suggested: "pro" });

/**
 * After a dropped connection: the new brief if it was saved all the same, else
 * null. The line can go down after the last word was written.
 */
async function savedAnyway(before: DailyBrief | null): Promise<DailyBriefResponse | null> {
  invalidate("/api/brief");
  const now = await cachedJson<Partial<DailyBriefResponse>>("/api/brief", 5 * 60_000).catch(() => null);
  const at = now?.brief?.generatedAt;
  return at && !now.house && now.brief?.items.length && at !== before?.generatedAt ? (now as DailyBriefResponse) : null;
}

/**
 * Today's brief: the saved one, and the one being written.
 *
 * Generation streams, so `shown` fills in as the text arrives and is then
 * swapped for the persisted brief (real ids, prices, what changed). Everything
 * a component needs to draw either is here; none of it knows about layout.
 */
export function useBrief(active: boolean) {
  const app = useApp();
  const api = useApi<DailyBriefResponse>("/api/brief", 5 * 60_000);
  const saved = api.data?.brief ?? null;
  const house = !!api.data?.house;
  const hasBrief = !!saved?.items.length;
  const canBuild = app.can("personal_brief");
  const left = app.remaining("sweep");
  const { refresh, setData } = api;

  const fetchedAt = useRef(0);
  useEffect(() => { if (api.data) fetchedAt.current = Date.now(); }, [api.data]);

  const [generating, setGenerating] = useState(false);
  const [draft, setDraft] = useState<DailyBrief | null>(null);
  const [genError, setGenError] = useState<ApiError | Error | null>(null);
  const busy = useRef(false);

  const outOfBriefs = useCallback(() => {
    const plan = app.me?.plan;
    openPaywall({ reason: "limit", meter: "sweep", plan: plan?.plan, suggested: plan && nextPlanFor("sweep", plan.plan), resetsAt: plan?.resetsAt });
  }, [app]);

  const generate = useCallback(async (from?: string) => {
    if (busy.current) return;
    if (!canBuild) { upgradeForBrief(); return; }
    busy.current = true;
    setGenerating(true); setGenError(null); setDraft(null);
    track("action", "sweep", from);
    let last: DailyBrief | null = null;
    try {
      // apiStream already coalesces chunks to one callback per animation frame,
      // so this parses at most once per frame rather than once per chunk.
      await apiStream("/api/brief", undefined, (acc) => {
        const b = previewBrief(acc);
        if (b) { last = b; setDraft(b); }
      });
      if (!(last as DailyBrief | null)?.items.length) {
        throw new Error("No ideas came back this time and nothing was saved. Try again in a few minutes.");
      }
      await refresh();
      void app.refreshMe();
      toast("Your brief is ready");
    } catch (err) {
      const kept = err instanceof ApiError && err.code === "offline" ? await savedAnyway(saved) : null;
      if (kept) {
        setData(kept);
        void app.refreshMe();
        toast("Your brief is ready");
        return;
      }
      // A 402 has already opened the paywall; anything else is shown inline.
      if (!(err instanceof ApiError && err.isUpgrade)) {
        setGenError(err instanceof Error ? err : new Error("Something went wrong"));
        // The reason and a retry sit under the market cards, below the fold on a phone.
        toast.error("Couldn’t write the brief");
      }
    } finally {
      busy.current = false;
      setGenerating(false);
      setDraft(null);
    }
  }, [canBuild, refresh, setData, saved, app]);

  // The screen stays mounted while hidden; refresh quietly on return only when
  // what we're showing is old enough that a new brief may exist.
  useEffect(() => {
    if (!active || busy.current) return;
    if (fetchedAt.current && Date.now() - fetchedAt.current > STALE_MS) void refresh();
  }, [active, refresh]);

  const loading = api.loading && !api.data;
  const loadError = !api.data ? api.error : null;
  return useMemo(() => ({
    shown: generating ? draft : saved, saved, house, hasBrief, canBuild, left,
    generating, genError, generate, outOfBriefs, refresh, loading, loadError,
  }), [generating, draft, saved, house, hasBrief, canBuild, left, genError, generate, outOfBriefs, refresh, loading, loadError]);
}

export type BriefState = ReturnType<typeof useBrief>;
