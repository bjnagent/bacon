"use client";

import { useState } from "react";
import { Button, UsageMeter, toast } from "@/components/ui";
import type { MeState } from "@/components/app/AppContext";
import { openPaywall } from "@/lib/client/paywall";
import { manageSubscription, restorePurchases } from "@/lib/client/billing";
import { PLAN_ORDER } from "@/lib/plans";
import { formatDay, meterRows, planActions, planStatus, planTitle, upgradeAdds } from "./plan";
import { useIsNative } from "./useNative";
import s from "./Account.module.css";

// The plan, what happens to it next, and what is left of this month as one
// ruled table. One main action; managing and restoring stay quiet beside it.

const Head = () => <h2 className="section-title">Your plan</h2>;

export function PlanCardSkeleton() {
  return (
    <div className={s.group} aria-busy="true">
      <Head />
      <div className={s.usage} aria-hidden="true">
        {[0, 1, 2, 3].map((i) => <div key={i} className={s.skelRow}><span className="ui-skel" style={{ width: `${38 + i * 6}%` }} /><span className="ui-skel" style={{ width: 54 }} /></div>)}
      </div>
    </div>
  );
}

export function PlanCardError({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <div className={s.group}>
      <Head />
      <div className={s.failed} role="alert">
        <p>Your plan didn&apos;t load. Check your connection and try again.</p>
        <Button size="sm" loading={retrying} onClick={onRetry}>Try again</Button>
      </div>
    </div>
  );
}

export default function PlanCard({ me, refreshMe }: { me: MeState; refreshMe: () => Promise<void> }) {
  const native = useIsNative();
  const [busy, setBusy] = useState<"manage" | "restore" | null>(null);

  const status = planStatus(me);
  const meters = meterRows(me);
  const adds = upgradeAdds(me);
  const actions = planActions(me, native);

  const nextPlan = PLAN_ORDER[PLAN_ORDER.indexOf(me.plan.plan) + 1] ?? null;
  const browse = () => openPaywall({ reason: "browse", plan: me.plan.plan, suggested: me.plan.source === "subscription" ? nextPlan : "pro" });

  const manage = async () => {
    setBusy("manage");
    try {
      await manageSubscription(me.plan.provider);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't open billing. Please try again.");
    } finally {
      // The Stripe portal navigates away; Apple's page opens over the app. Either way, settle.
      setBusy(null);
    }
  };

  const restore = async () => {
    setBusy("restore");
    try {
      const ok = await restorePurchases(me);
      await refreshMe();
      toast(ok ? "Purchases restored." : "No previous purchases found.", { kind: ok ? "success" : "info" });
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "Couldn't reach the App Store. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const quiet = actions.manage || actions.restore;
  return (
    <div className={s.group}>
      <div className={s.planHead}>
        <div>
          <Head />
          <p className={s.status} data-tone={status.tone} role={status.tone === "neg" ? "alert" : undefined}>
            <strong>{planTitle(me)}.</strong> {status.text}
          </p>
        </div>
        {actions.primary === "upgrade" && <Button variant="primary" onClick={browse}>{me.plan.source === "trial" && me.billingOpen ? "Choose a plan" : "See plans"}</Button>}
        {actions.primary === "fix_payment" && <Button variant="primary" loading={busy === "manage"} onClick={() => void manage()}>Update payment method</Button>}
        {actions.changePlan && <Button onClick={browse}>Change plan</Button>}
      </div>

      {meters.length > 0 && (
        <table className={s.usage} aria-label="Used this month">
          <thead>
            <tr><th scope="col">This month</th><td aria-hidden="true" /><th scope="col" className={s.used}>Used</th></tr>
          </thead>
          <tbody>
            {meters.map((m) => (
              <tr key={m.meter}>
                <th scope="row"><span className={s.item}>{m.name}</span><span className={s.help}>{m.help}</span></th>
                <td className={s.bar} aria-hidden="true"><UsageMeter used={m.used} limit={m.limit} /></td>
                <td className={`${s.used} t-num`}><strong>{m.used}</strong> of {m.limit}{m.left <= 0 && <span className={s.help}>None left</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <p className={s.note}>
        {[meters.length > 0 && `Starts again ${formatDay(me.plan.resetsAt)}.`, adds, actions.note].filter(Boolean).join(" ")}
      </p>

      {quiet && (
        <div className={s.actions}>
          {actions.manage && <Button variant="tonal" loading={busy === "manage"} disabled={busy === "restore"} onClick={() => void manage()}>Manage subscription</Button>}
          {actions.restore && <Button variant="ghost" loading={busy === "restore"} disabled={busy === "manage"} onClick={() => void restore()}>Restore purchases</Button>}
        </div>
      )}
    </div>
  );
}
