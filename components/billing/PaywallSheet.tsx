"use client";

import { useEffect, useState } from "react";
import { Check, CircleAlert, Info, Minus } from "lucide-react";
import { Sheet, Segmented, Button, Callout, toast } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { onPaywall, type PaywallRequest } from "@/lib/client/paywall";
import { loadStorePrices, startUpgrade, restorePurchases, type Interval } from "@/lib/client/billing";
import type { StorePrice, StorePrices } from "@/lib/client/purchases";
import { ApiError } from "@/lib/client/api";
import { isNative } from "@/lib/native";
import { track } from "@/lib/track";
import { useEvent } from "@/components/watchlist/useEvent";
import { PLANS, annualMonthly, annualSavingPct, formatPrice, type PlanId } from "@/lib/plans";
import { OFFERS, compareRows, headline, sharedFeatures, suggestedPlan, type PaidPlan } from "./compare";
import s from "./Paywall.module.css";

// Opened from anywhere, rendered once by the shell. It says why it opened, then
// shows the two paid plans side by side with that reason as the first row. The
// yolk marks one thing: the plan that fixes it. Roles are spelled out because the
// phone layout turns rows into grids, which makes browsers drop the table ones.
//
// It never shows a button that can't sell anything: while plans can't be bought,
// it says so first. In the iOS app the prices are the App Store's own, because
// that is what the person will be charged; ours are in US dollars.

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

  // undefined: not answered yet. null: nothing on sale.
  const [store, setStore] = useState<StorePrices | null | "failed" | undefined>(undefined);
  const loadPrices = useEvent(() => {
    setStore(undefined);
    loadStorePrices(app.me).then(setStore, () => setStore("failed"));
  });
  useEffect(() => { if (open && native) loadPrices(); }, [open, native, loadPrices]);
  const prices = store && store !== "failed" ? store : null;
  const closed = native ? store === null : app.me?.billingOpen === false;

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
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : "Couldn't reach the App Store. Please try again.");
    } finally { setBusy(null); }
  };

  if (!req) return null;
  const { title, body } = headline(req, current);
  const marked = suggestedPlan(req, current);
  const onTrial = app.me?.plan.source === "trial";
  // A plan the App Store doesn't sell for this period isn't offered.
  const offers = prices ? OFFERS.filter((id) => id === current || prices[id][interval]) : OFFERS;

  return (
    <Sheet open={open} onClose={close} title="Plans" variant="wide" initialFocus="sheet">
      <div className={s.intro}>
        <h2>{title}</h2>
        <p>{body}</p>
      </div>

      {closed && <div className={s.notice}><Callout tone="info" icon={<Info />}><strong>Paid plans aren’t open yet.</strong> You won’t be charged.</Callout></div>}
      {store === "failed" && (
        <div className={s.notice}>
          <Callout tone="neg" icon={<CircleAlert />}>
            <strong>Couldn’t get the prices from the App Store.</strong> Check your connection.
            <div className={s.retry}><Button size="sm" onClick={loadPrices}>Try again</Button></div>
          </Callout>
        </div>
      )}

      <Segmented<Interval>
        label="Billing period"
        value={interval}
        onChange={setInterval}
        options={[
          { value: "month", label: "Monthly" },
          { value: "year", label: native ? "Yearly" : `Yearly, save ${annualSavingPct("pro")}%` },
        ]}
      />

      <table role="table" className={s.table} aria-label="The plans side by side">
        <thead role="rowgroup">
          <tr role="row">
            <td role="cell" className={s.corner}>{!native ? "Prices in US dollars" : prices && "Prices from the App Store"}</td>
            {offers.map((id) => {
              const p = PLANS[id];
              return (
                <th role="columnheader" key={id} scope="col" className={s.plan} data-marked={id === marked || undefined}>
                  <span className={s.name}>{p.name}{id === marked && <span className="sr-only">, suggested</span>}</span>
                  {native ? <StorePriceText price={prices?.[id][interval]} interval={interval} loading={store === undefined} /> : <>
                    <span className={s.price}><span className={s.amount}>{formatPrice(interval === "year" ? annualMonthly(id) : p.price.monthly)}</span> <span className={s.per}>a month</span></span>
                    <span className={s.billed}>{interval === "year" ? `${formatPrice(p.price.annual)} billed yearly` : "Billed monthly"}</span>
                  </>}
                  {current === id
                    ? <span className={s.current}>Your plan</span>
                    : (native ? prices : !closed) && <Button variant={id === marked ? "primary" : "secondary"} block loading={busy === id} disabled={!!busy && busy !== id} onClick={() => void choose(id)}>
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
              {offers.map((id) => <td role="cell" key={id} className="t-num"><Cell value={r.cells[id]} /></td>)}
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
        {closed ? "" : native
          ? "Payment is charged to your Apple ID at confirmation. Subscriptions renew automatically unless cancelled at least 24 hours before the end of the current period; manage or cancel in your App Store account settings."
          : "Plus applicable tax. Renews automatically. Cancel any time from Account, under Your plan."}
        {!closed && " "}Bacon is a research tool, not investment advice.
      </p>
      <div className={s.links}>
        {native && <button type="button" onClick={() => void restore()} disabled={busy === "restore"}>{busy === "restore" ? "Restoring" : "Restore purchases"}</button>}
        <a href="/legal/terms" target="_blank" rel="noopener">Terms</a>
        <a href="/legal/privacy" target="_blank" rel="noopener">Privacy</a>
      </div>
    </Sheet>
  );
}

/** Apple's price for the whole period leads; what that is a month is the small print. */
function StorePriceText({ price, interval, loading }: { price: StorePrice | null | undefined; interval: Interval; loading: boolean }) {
  if (loading) return <span className={s.price} role="status" aria-label="Loading prices"><span className={`ui-skel ${s.wait}`} /></span>;
  if (!price) return null;
  return (
    <>
      <span className={s.price}><span className={s.amount} data-store="">{price.price}</span> <span className={s.per}>{interval === "year" ? "a year" : "a month"}</span></span>
      <span className={s.billed}>{interval === "month" ? "Billed monthly" : price.perMonth ? `Billed yearly, ${price.perMonth} a month` : "Billed yearly"}</span>
    </>
  );
}

function Cell({ value }: { value: number | boolean }) {
  if (typeof value === "number") return <>{value}</>;
  return value
    ? <span className={s.yes}><Check aria-hidden="true" /><span className="sr-only">Included</span></span>
    : <span className={s.no}><Minus aria-hidden="true" /><span className="sr-only">Not included</span></span>;
}
