"use client";

import { useRef, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { Button, List, Row, Switch, toast } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { apiFetch, ApiError, useApi } from "@/lib/client/api";
import { openPaywall } from "@/lib/client/paywall";
import { invalidate } from "@/lib/clientCache";
import { PLANS, cheapestPlanWith, type Feature } from "@/lib/plans";
import { APP_STORE_URL } from "@/components/marketing/site";
import { normalizeSettings, voicesPreview, type Settings, type SettingsPatch } from "./settings";
import { useIsNative } from "./useNative";
import VoicesSheet from "./VoicesSheet";
import s from "./Account.module.css";

type Key = keyof SettingsPatch;

function SkeletonRows({ n }: { n: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="ui-row" aria-hidden="true">
          <span className="ui-row-body">
            <span className="ui-skel" style={{ display: "block", height: 14, width: "45%", marginBottom: 6 }} />
            <span className="ui-skel" style={{ display: "block", height: 11, width: "70%" }} />
          </span>
        </div>
      ))}
    </>
  );
}

export default function AlertSettings({ voicesOpen, setVoicesOpen }: {
  voicesOpen: boolean;
  setVoicesOpen: (open: boolean) => void;
}) {
  const app = useApp();
  const native = useIsNative();
  const { data, error, loading, refresh, setData } = useApi<{ settings: Settings; emailReady?: boolean }>("/api/settings", 60_000);
  const settings = data?.settings ? normalizeSettings(data.settings as unknown as Record<string, unknown>) : null;

  /**
   * Optimistic writes, per key. Each key remembers the last value the server
   * accepted (`base`) and a sequence number, so a fast on-off-on that fails
   * halfway rolls back to what is actually saved — never to an intermediate
   * tap — and a slow early response can't undo a later one.
   */
  const pending = usePendingWrites();

  const save = async (patch: SettingsPatch, what: string): Promise<boolean> => {
    if (!settings) return false;
    const mine = pending.begin(patch, settings);
    setData((d) => (d ? { ...d, settings: { ...d.settings, ...patch } } : d));
    try {
      await apiFetch("/api/settings", { method: "PATCH", body: patch });
      pending.succeed(patch, mine);
      // Today and the brief read the same endpoint through the shared cache.
      invalidate("/api/settings");
      return true;
    } catch (err) {
      const rollback = pending.fail(mine);
      if (Object.keys(rollback).length) setData((d) => (d ? { ...d, settings: { ...d.settings, ...rollback } } : d));
      // A 402 has already opened the paywall for the right feature; a toast on top would be noise.
      if (!(err instanceof ApiError && err.isUpgrade)) {
        const msg = err instanceof ApiError && err.code === "offline" ? "You're offline, so that change wasn't saved." : `Couldn't save ${what}. Please try again.`;
        toast.error(msg, { label: "Retry", run: () => void save(patch, what) });
      }
      return false;
    }
  };

  const locked = (feature: Feature) => !app.can(feature);
  const unlock = (feature: Feature) => openPaywall({
    reason: "feature", feature, plan: app.me?.plan?.plan ?? "free", suggested: cheapestPlanWith(feature),
  });
  const lockBadge = (feature: Feature) => (
    <span className={s.lock}><Lock aria-hidden="true" />Part of {PLANS[cheapestPlanWith(feature)].name}</span>
  );

  /** A boolean preference row: a switch when the plan includes it, a paywall door when it doesn't. */
  const toggleRow = (o: { feature?: Feature; title: string; sub: ReactNode; checked: boolean; patch: (v: boolean) => SettingsPatch; what: string; before?: (v: boolean) => Promise<boolean> }) => {
    if (o.feature && locked(o.feature)) {
      const f = o.feature;
      return <Row key={o.title} title={o.title} sub={o.sub} trailing={lockBadge(f)} chevron onClick={() => unlock(f)} />;
    }
    return (
      <Row
        key={o.title} title={o.title} sub={o.sub}
        trailing={<Switch label={o.title} checked={o.checked} onChange={(v) => void (async () => {
          if (o.before && !(await o.before(v))) return;
          await save(o.patch(v), o.what);
        })()} />}
      />
    );
  };

  let body: ReactNode;
  if (!settings && error && !loading) {
    body = (
      <div className={s.failed} role="alert">
        <p>{error.code === "offline" ? "You're offline. Your settings will load when you reconnect." : "Your settings didn't load."}</p>
        <Button size="sm" loading={loading} onClick={() => void refresh()}>Try again</Button>
      </div>
    );
  } else if (!settings) {
    body = <SkeletonRows n={5} />;
  } else {
    const briefOn = settings.scout_interval_minutes > 0;
    body = (
      <>
        {toggleRow({
          feature: "personal_brief", title: "Daily personal brief",
          sub: "Written every day from the names and themes you follow.",
          checked: briefOn, patch: (v) => ({ scout_interval_minutes: v ? 1440 : 0 }), what: "the daily brief",
        })}
        {toggleRow({
          feature: "kill_watch", title: "Alerts when an idea breaks",
          sub: "Each idea says what would prove it wrong. Bacon checks for that every day and tells you on Today.",
          checked: settings.watch_enabled, patch: (v) => ({ watch_enabled: v }), what: "idea alerts",
        })}
        {/* No switch for an email that can't be sent. */}
        {data?.emailReady && toggleRow({
          feature: "email_brief", title: "Morning email",
          // The email carries the personal brief; without it there is nothing to send.
          sub: briefOn || locked("personal_brief") ? "Your brief in your inbox every day, and a note if an idea breaks." : "Turn on the daily brief to get it by email.",
          checked: settings.brief_email_enabled, patch: (v) => ({ brief_email_enabled: v }), what: "morning email",
        })}
        {native
          ? toggleRow({
            feature: "push_alerts", title: "Push notifications",
            sub: "When your brief is ready, and when an idea breaks.",
            checked: settings.push_enabled, patch: (v) => ({ push_enabled: v }), what: "notifications",
            // Turning push ON is the moment to ask iOS — never at launch. The
            // preference only means something once the device is registered.
            before: async (on) => {
              if (!on) return true;
              const { requestPushPermission } = await import("@/lib/client/push");
              const perm = await requestPushPermission();
              if (perm === "granted") return true;
              if (perm === "denied") {
                toast.error("Notifications are off for Bacon in iOS Settings.", {
                  label: "Open Settings",
                  run: () => window.location.assign("app-settings:"),
                });
              }
              return false;
            },
          })
          : APP_STORE_URL && !locked("push_alerts") && <Row title="Push notifications" sub="Turn these on in the iPhone app." />}
        {locked("personal_brief")
          ? <Row title="Voices you follow" sub="People on X whose calls your brief checks." chevron trailing={lockBadge("personal_brief")} onClick={() => unlock("personal_brief")} />
          : (
            <Row
              title="Voices you follow" sub="People on X whose calls your brief checks."
              value={<span className={s.rowValue}>{voicesPreview(settings.voices)}</span>}
              chevron onClick={() => setVoicesOpen(true)}
            />
          )}
      </>
    );
  }

  return (
    <>
      <List>{body}</List>
      <VoicesSheet
        open={voicesOpen && !!settings}
        initial={settings?.voices ?? ""}
        onClose={() => setVoicesOpen(false)}
        onSave={(voices) => save({ voices }, "your voices")}
      />
    </>
  );
}

// ---------------------------------------------------------------- pending writes

function usePendingWrites() {
  const ref = useRef<Partial<Record<Key, { seq: number; base: unknown }>>>({});
  return {
    begin(patch: SettingsPatch, current: Settings): Partial<Record<Key, number>> {
      const mine: Partial<Record<Key, number>> = {};
      for (const k of Object.keys(patch) as Key[]) {
        const prev = ref.current[k];
        const seq = (prev?.seq ?? 0) + 1;
        ref.current[k] = { seq, base: prev ? prev.base : current[k] };
        mine[k] = seq;
      }
      return mine;
    },
    succeed(patch: SettingsPatch, mine: Partial<Record<Key, number>>) {
      for (const k of Object.keys(mine) as Key[]) {
        const cur = ref.current[k];
        if (!cur) continue;
        if (cur.seq === mine[k]) delete ref.current[k];
        // A later write is still in flight: if it fails, this value is the one to return to.
        else cur.base = patch[k];
      }
    },
    fail(mine: Partial<Record<Key, number>>): SettingsPatch {
      const rollback: Record<string, unknown> = {};
      for (const k of Object.keys(mine) as Key[]) {
        const cur = ref.current[k];
        if (cur && cur.seq === mine[k]) { rollback[k] = cur.base; delete ref.current[k]; }
      }
      return rollback as SettingsPatch;
    },
  };
}
