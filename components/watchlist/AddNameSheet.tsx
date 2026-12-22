"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Check, Plus } from "lucide-react";
import { AssetTile, Button, Callout, Chip, Move, PriceText, Sheet } from "@/components/ui";
import { useApp } from "@/components/app/AppContext";
import { CompanyMatches } from "@/components/CompanyMatches";
import { useCompanies } from "@/lib/client/companies";
import { useSeries } from "@/lib/client/market";
import { openPaywall } from "@/lib/client/paywall";
import { namesLead, type Company } from "@/lib/companies";
import { needsClass } from "@/lib/instruments";
import { PLANS, PLAN_ORDER, type PlanId } from "@/lib/plans";
import { CLASS_OPTIONS, guessClass, lastMove, nameOf, POPULAR, priceKey } from "./logic";
import { useEvent } from "./useEvent";
import s from "./Watchlist.module.css";

/** Plan usage for the watchlist; null max = unmetered (operator / billing not set up). */
export function useWatchlistCap() {
  const app = useApp();
  const me = app.me;
  const unmetered = !me || me.plan.source === "operator" || me.plan.source === "fallback";
  const max = unmetered ? null : me.watchlistMax;
  const used = app.watchlist.length;
  const plan: PlanId = me?.plan.plan ?? "free";
  const suggested = PLAN_ORDER.find((p) => PLAN_ORDER.indexOf(p) > PLAN_ORDER.indexOf(plan) && PLANS[p].watchlistMax > PLANS[plan].watchlistMax) ?? null;
  const atCap = max != null && used >= max;
  const upgrade = () => openPaywall({
    reason: "limit", plan, suggested,
    error: `You’re following ${used} of ${max ?? used} ${max === 1 ? "name" : "names"} on ${PLANS[plan].name}.`,
  });
  return { used, max, atCap, plan, upgrade };
}

/** What the typed symbol will be priced as, so a typo shows before it is tracked. */
function Preview({ symbol, cls }: { symbol: string; cls: string }) {
  const want = priceKey(symbol, cls);
  const [key, setKey] = useState<string | null>(null);
  // Only a settled entry is looked up, not every keystroke on the way to it.
  useEffect(() => {
    const id = setTimeout(() => setKey(want || null), 450);
    return () => clearTimeout(id);
  }, [want]);
  const prices = useSeries([key]);
  const series = prices.get(key);
  if (!symbol) return <>Any stock, fund, coin, currency pair or commodity.</>;
  if (key !== want || (prices.loading && !series)) return <>Looking for a price</>;
  if (!series) return <>No price found for {nameOf({ symbol, asset_class: cls })}. Try the full company name.</>;
  const move = lastMove(series);
  return <span className={s.preview}><strong>{series.label}</strong><PriceText series={series} /><Move value={move.value} unit={move.unit} /></span>;
}

export default function AddNameSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const app = useApp();
  const cap = useWatchlistCap();
  const [sym, setSym] = useState("");
  const [cls, setCls] = useState<string | null>(null); // null = follow the guess
  const [kindOpen, setKindOpen] = useState(false);
  /** The company chosen from the matches, so the button can say its name. */
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clean = sym.trim().toUpperCase();
  const effectiveCls = cls ?? guessClass(clean);
  const already = clean ? app.isTracked(clean, effectiveCls) : false;
  const companies = useCompanies(sym, open);
  const lead = cls === null && namesLead(companies, sym) ? companies[0] : null;
  const pick = (c: Company) => { setSym(c.symbol); setCls("Equity / Stock"); setPicked(c.name); };

  const close = useEvent(() => { setSym(""); setCls(null); setKindOpen(false); setPicked(null); onClose(); });

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!clean || busy) return;
    // "nike" names a company, not a ticker: settle on it first, so what gets
    // tracked is on screen before it is tracked.
    if (lead) { pick(lead); return; }
    if (already) { close(); return; }
    setBusy(true);
    // trackSymbol owns the toast, and a 402 from the server opens the paywall.
    const ok = await app.trackSymbol(clean, effectiveCls);
    setBusy(false);
    if (ok) close();
  };

  return (
    <Sheet open={open} onClose={close} title="Follow something">
      <form className={s.fields} onSubmit={submit}>
        <div className="ui-field">
          <label className="ui-label" htmlFor="wl-add-sym">Company, ticker or pair</label>
          <input
            id="wl-add-sym" className="ui-input" autoComplete="off" autoCapitalize="words" spellCheck={false}
            enterKeyHint="done" placeholder="Nvidia, BTC or EUR/USD" maxLength={40} aria-describedby="wl-add-hint"
            value={sym} onChange={(e) => { setSym(e.target.value); setPicked(null); if (picked) setCls(null); }}
          />
          <span className="ui-hint" id="wl-add-hint" aria-live="polite"><Preview symbol={clean} cls={effectiveCls} /></span>
          {cls === null && <CompanyMatches matches={companies} typed={sym} onPick={pick} />}
        </div>

        {clean && !lead && !already && (
          kindOpen || (cls === null && needsClass(clean)) ? (
            <div className="ui-field">
              <span className="ui-label" id="wl-add-cls">What is {clean}?</span>
              <div className={s.chips} role="group" aria-labelledby="wl-add-cls">
                {CLASS_OPTIONS.map((o) => (
                  <Chip key={o.value} pressed={effectiveCls === o.value} onClick={() => { setCls(o.value); setKindOpen(true); }}>{o.label}</Chip>
                ))}
              </div>
            </div>
          ) : (
            <p className={s.kind}>
              Type: {CLASS_OPTIONS.find((o) => o.value === effectiveCls)?.label.toLowerCase()}.{" "}
              <button type="button" className={s.inline} onClick={() => setKindOpen(true)}>Change</button>
            </p>
          )
        )}

        {cap.atCap ? (
          <Callout tone="accent">
            <strong>Your watchlist is full.</strong> You’re following {cap.used} of {cap.max ?? cap.used} on {PLANS[cap.plan].name}. Remove one, or move up a plan to follow more.
            <div className={s.calloutActions}><Button size="sm" variant="primary" onClick={cap.upgrade}>See plans</Button></div>
          </Callout>
        ) : clean && (
          <Button type="submit" variant={already ? "secondary" : "primary"} size="lg" block icon={already ? <Check /> : lead ? undefined : <Plus />} loading={busy} disabled={!clean || already}>
            {lead ? `Choose ${lead.name}` : already ? "Already following" : `Follow ${picked ?? nameOf({ symbol: clean, asset_class: effectiveCls })}`}
          </Button>
        )}

        {!clean && (
          <div className="ui-field">
            <span className="ui-label" id="wl-add-popular">Popular</span>
            <ul className={s.popular} aria-labelledby="wl-add-popular">
              {POPULAR.map((p) => {
                const on = app.isTracked(p.symbol);
                return (
                  <li key={p.symbol}>
                    <button
                      type="button" aria-pressed={on} aria-label={on ? `Following ${p.name}` : `Follow ${p.name}`}
                      onClick={() => { if (on) return; if (cap.atCap) cap.upgrade(); else void app.trackSymbol(p.symbol, p.cls); }}
                    >
                      <AssetTile symbol={p.symbol} cls={p.cls} name={p.name} size={38} />
                      <span>{p.name}</span>
                      {on ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </form>
    </Sheet>
  );
}
