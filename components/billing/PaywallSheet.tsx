"use client";

import { useEffect, useState } from "react";
import { Check, Minus } from "lucide-react";
import { Sheet, Segmented, Button, toast } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { onPaywall, type PaywallRequest } from "@/lib/client/paywall";
import { startUpgrade, restorePurchases, type Interval } from "@/lib/client/billing";
import { ApiError } from "@/lib/client/api";
import { isNative } from "@/lib/native";
import { track } from "@/lib/track";
import { PLANS, annualMonthly, annualSavingPct, formatPrice, type PlanId } from "@/lib/plans";
import { OFFERS, compareRows, headline, sharedFeatures, suggestedPlan, type PaidPlan } from "./compare";
import s from "./Paywall.module.css";

// Opened from anywhere, rendered once by the shell. It says why it opened, then
// shows the two paid plans side by side with that reason as the first row. The
// yolk marks one thing: the plan that fixes it. Roles are spelled out because the
// phone layout turns rows into grids, which makes browsers drop the table ones.

export default function PaywallSheet() {
  const app = useApp();
  const [req, setReq] = useState<PaywallRequest | null>(null);
  const [interval, setInterval] = useState<Interval>("year");
  const [busy, setBusy] = useState<PlanId | "restore" | null>(null);

  useEffect(() => onPaywall((r) => { setReq(r); track("view", "paywall", r.feature ?? r.meter ?? r.reason ?? "browse"); }), []);

  const current: PlanId = app.me?.plan.source === "subscription" ? app.me.plan.plan : "free";
  const native = isNative();
  const open = !!req;
  const close = () => { setReq(null); setBusy(null); };

  const choose = async (plan: PaidPlan) => {
    setBusy(plan);
    track("action", "upgrade-start", `${plan}:${interval}`);
    try {
      const r = await startUpgrade(plan, interval, app.me);
      if (r === "purchased") {
        await app.refreshMe();
        toast(`Welcome to ${PLANS[plan].name}.`);
        close();
      } else if (r === "cancelled") {
        setBusy(null);
      }
    } catch (err) {
      setBusy(null);
      toast.error(err instanceof ApiError || err instanceof Error ? err.message : "Couldn't start checkout. Please try again.");
    }
  };

  const restore = async () => {
    setBusy("restore");
    try {
      const ok = await restorePurchases(app.me);
      await app.refreshMe();
      toast(ok ? "Purchases restored." : "No previous purchases found.", { kind: ok ? "success" : "info" });
      if (ok) close();
    } finally { setBusy(null); }
  };

  if (!req) return null;
  const { title, body } = headline(req, current);
  const marked = suggestedPlan(req, current);
  const onTrial = app.me?.plan.source === "trial";

  return (
    <Sheet open={open} onClose={close} title="Plans" variant="wide" initialFocus="sheet">
      <div className={s.intro}>
        <h2>{title}</h2>
        <p>{body}</p>
      </div>

      <Segmented<Interval>
        label="Billing period"
        value={interval}
        onChange={setInterval}
        options={[
          { value: "month", label: "Monthly" },
          { value: "year", label: `Yearly, save ${annualSavingPct("pro")}%` },
        ]}
      />

      <table role="table" className={s.table} aria-label="The plans side by side">
        <thead role="rowgroup">
          <tr role="row">
            <td role="cell" className={s.corner}>Prices in US dollars</td>
            {OFFERS.map((id) => {
              const p = PLANS[id];
              return (
                <th role="columnheader" key={id} scope="col" className={s.plan} data-marked={id === marked || undefined}>
                  <span className={s.name}>{p.name}{id === marked && <span className="sr-only">, suggested</span>}</span>
                  <span className={s.price}><span className={s.amount}>{formatPrice(interval === "year" ? annualMonthly(id) : p.price.monthly)}</span> <span className={s.per}>a month</span></span>
                  <span className={s.billed}>{interval === "year" ? `${formatPrice(p.price.annual)} billed yearly` : "Billed monthly"}</span>
                  {current === id
                    ? <span className={s.current}>Your plan</span>
                    : <Button variant={id === marked ? "primary" : "secondary"} block loading={busy === id} disabled={!!busy && busy !== id} onClick={() => void choose(id)}>
                        {onTrial && id === "pro" ? "Keep Pro" : `Get ${p.name}`}
                      </Button>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {compareRows(req).map((r) => (
            <tr role="row" key={r.key}>
              <th role="rowheader" scope="row"><span className={s.label}>{r.label}</span>{r.help && <span className={s.help}>{r.help}</span>}</th>
              {OFFERS.map((id) => <td role="cell" key={id} className="t-num"><Cell value={r.cells[id]} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className={s.fine}>Reports, tests, messages, briefs and refreshes are counted each calendar month.</p>

      <h3 className={s.both}>Both plans include</h3>
      <ul className={s.shared}>
        {sharedFeatures(req).map((f) => <li key={f.key}><strong>{f.label}</strong><span>{f.help}</span></li>)}
      </ul>

      <p className={s.fine}>
        {native
          ? "Payment is charged to your Apple ID at confirmation. Subscriptions renew automatically unless cancelled at least 24 hours before the end of the current period; manage or cancel in your App Store account settings."
          : "Plus applicable tax. Renews automatically. Cancel any time from Account, under Your plan."}
        {" "}Bacon is a research tool, not investment advice.
      </p>
      <div className={s.links}>
        {native && <button type="button" onClick={() => void restore()} disabled={busy === "restore"}>{busy === "restore" ? "Restoring" : "Restore purchases"}</button>}
        <a href="/legal/terms" target="_blank" rel="noopener">Terms</a>
        <a href="/legal/privacy" target="_blank" rel="noopener">Privacy</a>
      </div>
    </Sheet>
  );
}

function Cell({ value }: { value: number | boolean }) {
  if (typeof value === "number") return <>{value}</>;
  return value
    ? <span className={s.yes}><Check aria-hidden="true" /><span className="sr-only">Included</span></span>
    : <span className={s.no}><Minus aria-hidden="true" /><span className="sr-only">Not included</span></span>;
}
