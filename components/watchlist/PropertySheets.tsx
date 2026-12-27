"use client";

import { useState, type FormEvent } from "react";
import { ChevronDown, CircleAlert, RefreshCw, Trash2 } from "lucide-react";
import { Button, Callout, Move, Sheet, toast } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { useApp } from "@/components/app/AppContext";
import { apiFetch, ApiError } from "@/lib/client/api";
import { invalidate } from "@/lib/clientCache";
import OutOfRefreshes from "./OutOfRefreshes";
import { formatDay, oneRefreshHint } from "./logic";
import { useEvent } from "./useEvent";
import {
  OUTLOOK_DRIVERS, marketLevel, marketTitle, money, outlookStance, quarterLabel, todayYmd, validateProperty,
  type Holding, type Market, type Outlook,
} from "./propertyLogic";
import s from "./Watchlist.module.css";

/** One market: the official index, then Bacon's outlook and what would prove it wrong. */
export function OutlookSheet({ market, outlook, savedAt, busy, otherBusy, onRefresh, onClose }: {
  market: Market;
  outlook: Outlook | null;
  savedAt: string | null;
  busy: boolean;
  otherBusy: boolean;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const app = useApp();
  const left = app.remaining("deep");
  const st = market.stats;
  const parts: [string, string | undefined][] = outlook ? [
    ["Would confirm it", outlook.confirm],
    ["Would break it", outlook.kill],
    ...OUTLOOK_DRIVERS.map((d): [string, string | undefined] => [d.label, outlook[d.key]]),
    ["Drivers", outlook.drivers],
    ["Next 12 months", outlook.scenarios],
    ["5 and 10 years", outlook.longrun],
    ["Rent or buy", outlook.carry],
  ] : [];
  return (
    <Sheet open onClose={onClose} title={marketTitle(market.label)} variant="side" initialFocus="sheet">
      <div className={s.sheet}>
        {st ? (
          <section aria-label="The index">
            <div>
              <p className={s.quote}>
                <span className="t-num">{marketLevel(market)}</span>
                <span><Move value={st.yoyPct} /> over a year</span>
                <span><Move value={st.qoqPct} /> on the quarter</span>
              </p>
              <span className={s.fine}>{market.unit === "price" ? "Mean price" : "Index level"} for {quarterLabel(st.latest.date)}, from {market.source}. Published quarterly, so it runs behind.</span>
            </div>
            <Sparkline points={st.spark} days={st.spark.length} width={300} height={88} />
          </section>
        ) : (
          <Callout tone="warn" icon={<CircleAlert />}><strong>No index level right now.</strong> {market.source} didn’t answer, so there is nothing to show here.</Callout>
        )}

        <section aria-label="Bacon’s outlook">
          {outlook ? (
            <>
              <div aria-live="polite">
                <p className={s.standfirst}><strong>{outlookStance(outlook)}.</strong> {outlook.read}</p>
                {(busy || savedAt) && <span className={s.fine}>{busy ? "Still writing" : `Written ${savedAt}`}</span>}
              </div>
              <dl className={s.facts}>
                {outlook.verdict && <><dt>In short</dt><dd>{outlook.verdict}</dd></>}
                {parts.map(([label, text]) => text ? <div key={label} style={{ display: "contents" }}><dt>{label}</dt><dd>{text}</dd></div> : null)}
              </dl>
              {(outlook.scenarios || outlook.longrun) && <p className={s.fine}>The look ahead is an estimate, not a forecast anyone has checked.</p>}
            </>
          ) : (
            <p className={s.sentence} role={busy ? "status" : undefined}>
              {busy ? "Reading up on policy, rates, supply and rents. This takes about half a minute." : "No outlook yet. Bacon reads up on policy, rates, supply and rents here, then says what it thinks and what would prove it wrong."}
            </p>
          )}
          {left === 0 && !busy ? <OutOfRefreshes meter="deep" /> : (
            <div className={s.spend}>
              <Button variant="tonal" icon={<RefreshCw />} loading={busy} disabled={otherBusy} onClick={onRefresh}>
                {busy ? "Writing" : outlook ? "Write a new outlook" : "Write the outlook"}
              </Button>
              <span>{otherBusy ? "Another outlook is being written." : oneRefreshHint(left, "deep")}</span>
            </div>
          )}
        </section>
      </div>
    </Sheet>
  );
}

/** One of the member's properties: the estimate, how it was derived, and removal. */
export function HoldingSheet({ h, market, onClose, onRemoved }: { h: Holding; market: Market | undefined; onClose: () => void; onRemoved: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const ccy = market?.currency ?? "";
  const v = h.valuation;

  const remove = async () => {
    setRemoving(true);
    try {
      await apiFetch(`/api/property/${h.id}`, { method: "DELETE" });
      invalidate("/api/property");
      toast(`Removed ${h.label}`);
      onRemoved();
    } catch (err) {
      setRemoving(false);
      toast.error(err instanceof Error ? err.message : "Couldn’t remove that. Try again.");
    }
  };

  return (
    <Sheet
      open onClose={onClose} title={h.label} initialFocus="sheet"
      footer={confirming ? (
        <div role="group" aria-label={`Remove ${h.label}?`}>
          <p className={s.confirmText} style={{ marginBottom: 12 }}>Remove {h.label}? You can add it again, but you’ll need the price and date.</p>
          <div className={s.pair}>
            <Button onClick={() => setConfirming(false)} disabled={removing}>Keep it</Button>
            <Button variant="danger" loading={removing} onClick={() => void remove()}>Remove</Button>
          </div>
        </div>
      ) : <Button variant="ghost" block icon={<Trash2 />} onClick={() => setConfirming(true)}>Remove this property</Button>}
    >
      <div className={s.sheet}>
        {v ? (
          <div>
            <p className={s.quote}><span className="t-num">{money(v.value, ccy)}</span><span><Move value={v.deltaPct} /> since you bought</span></p>
            <span className={s.fine}>An estimate from the {quarterLabel(v.asOfDate)} index, not an appraisal.</span>
          </div>
        ) : (
          <Callout tone="warn" icon={<CircleAlert />}>
            {market?.stats
              ? <><strong>No estimate for this one.</strong> The index for this market starts after you bought it.</>
              : <><strong>No estimate right now.</strong> The index for this market isn’t available, and Bacon doesn’t fill it in.</>}
          </Callout>
        )}
        <dl className={s.facts} data-short>
          <dt>Market</dt><dd>{market ? marketTitle(market.label) : h.market_key}</dd>
          <dt>You paid</dt><dd>{money(Number(h.purchase_price), ccy)} on {formatDay(h.purchase_date)}</dd>
          {v && <><dt>Index then</dt><dd>{v.entryLevel != null && `${v.entryLevel.toLocaleString("en-US", { maximumFractionDigits: 1 })} in `}{quarterLabel(v.entryDate)}</dd></>}
          {v && <><dt>Index now</dt><dd>{v.asOfLevel != null && `${v.asOfLevel.toLocaleString("en-US", { maximumFractionDigits: 1 })} in `}{quarterLabel(v.asOfDate)}</dd></>}
          {market && <><dt>Source</dt><dd>{market.source}</dd></>}
          {h.notes && <><dt>Notes</dt><dd>{h.notes}</dd></>}
        </dl>
        <p className={s.fine}>The estimate moves what you paid in line with the index. It knows nothing about the home itself, renovations, the lease or the cost of selling.</p>
      </div>
    </Sheet>
  );
}

const EMPTY_FORM = { label: "", market_key: "sg-hdb", purchase_price: "", purchase_date: "" };
type FieldKey = "label" | "market_key" | "purchase_price" | "purchase_date";

/** Add a property: name, market, what was paid and when. Validated here and again on the server. */
export function AddPropertySheet({ open, markets, onClose, onAdded }: { open: boolean; markets: Market[]; onClose: () => void; onAdded: () => void }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const [today] = useState(() => todayYmd(new Date()));
  const market = markets.find((m) => m.key === form.market_key);

  const set = (k: FieldKey, v: string) => { setForm((f) => ({ ...f, [k]: v })); if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined })); };
  const close = useEvent(() => { setErrors({}); onClose(); });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const errs = validateProperty(form, today);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      await apiFetch("/api/property", { body: { ...form, label: form.label.trim(), purchase_price: Number(form.purchase_price.replace(/[,\s]/g, "")) } });
      invalidate("/api/property");
      toast(`Added ${form.label.trim()}`);
      setForm({ ...EMPTY_FORM, market_key: form.market_key });
      onAdded();
      close();
    } catch (err) {
      if (err instanceof ApiError && err.isUpgrade) return; // the paywall is already up
      const field = err instanceof ApiError && typeof err.body.field === "string" ? (err.body.field as FieldKey) : null;
      if (field) setErrors({ [field]: err instanceof Error ? err.message : "Check this field." });
      else toast.error(err instanceof Error ? err.message : "Couldn’t save that property. Try again.");
    } finally { setSaving(false); }
  };

  const err = (k: FieldKey) => errors[k] ? <span className={s.fieldErr} id={`prop-${k}-err`}>{errors[k]}</span> : null;

  return (
    <Sheet open={open} onClose={close} title="Add a property">
      <form className={s.fields} onSubmit={submit} noValidate>
        <div className="ui-field">
          <label className="ui-label" htmlFor="prop-label">Name</label>
          <input id="prop-label" className="ui-input" placeholder="Tampines 4-room" maxLength={80} value={form.label}
            aria-invalid={!!errors.label} aria-describedby={errors.label ? "prop-label-err" : undefined}
            onChange={(e) => set("label", e.target.value)} />
          {err("label")}
        </div>
        <div className="ui-field">
          <label className="ui-label" htmlFor="prop-market">Market</label>
          <div className={s.selectWrap}>
            <select id="prop-market" className="ui-select" value={form.market_key} onChange={(e) => set("market_key", e.target.value)}
              aria-invalid={!!errors.market_key}>
              {markets.length === 0 && <option value="sg-hdb">Singapore, HDB resale</option>}
              {markets.map((m) => <option key={m.key} value={m.key}>{marketTitle(m.label)}</option>)}
            </select>
            <ChevronDown aria-hidden="true" />
          </div>
          {err("market_key")}
          {market && <span className="ui-hint">Follows {market.source}{market.stats ? "" : ", which isn’t available right now"}.</span>}
        </div>
        <div className={s.formGrid}>
          <div className="ui-field">
            <label className="ui-label" htmlFor="prop-price">What you paid</label>
            <div className={s.prefixed}>
              <span className={s.prefix} aria-hidden="true">{market?.currency ?? ""}</span>
              <input id="prop-price" className="ui-input" inputMode="numeric" placeholder="612,000" value={form.purchase_price}
                aria-invalid={!!errors.purchase_price} aria-describedby={errors.purchase_price ? "prop-purchase_price-err" : undefined}
                onChange={(e) => set("purchase_price", e.target.value)} />
            </div>
            {err("purchase_price")}
          </div>
          <div className="ui-field">
            <label className="ui-label" htmlFor="prop-date">When you bought it</label>
            <input id="prop-date" className="ui-input" type="date" max={today} value={form.purchase_date}
              aria-invalid={!!errors.purchase_date} aria-describedby={errors.purchase_date ? "prop-purchase_date-err" : undefined}
              onChange={(e) => set("purchase_date", e.target.value)} />
            {err("purchase_date")}
          </div>
        </div>
        <Button type="submit" variant="primary" size="lg" block loading={saving}>Add this property</Button>
        <p className={s.fine}>Bacon scales what you paid by the market’s index since then. It’s an estimate, not an appraisal.</p>
      </form>
    </Sheet>
  );
}
