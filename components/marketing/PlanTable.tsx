import Link from "next/link";
import type { ReactNode } from "react";
import { emailEnabled } from "@/lib/email";
import {
  FEATURE_LABEL, METER_LABEL, PLANS, PLAN_ORDER, ROUTE_GATES, TRIAL_DAYS,
  annualMonthly, annualSavingPct, cheapestPlanWith, formatPrice, planHas,
  type Feature, type Meter, type PlanId,
} from "@/lib/plans";
import { IconCheck, IconMinus } from "./icons";
import { APP_STORE_URL, SIGN_UP } from "./site";
import s from "./PlanTable.module.css";

// The plans: a card each on the landing page, and everything in one table on
// /pricing. Every price, allowance and tick is read from
// lib/plans, the same catalog the paywall shows and the server enforces, so
// neither page can drift from what people are charged or allowed.
//
// The roles are spelled out because the phone layout turns rows into grids, and
// some browsers stop treating a table as one when its display changes.

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const listJoin = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);

export const METERS = Object.keys(METER_LABEL) as Meter[];

// Which tools draw down the "pressure test" meter, straight from the gate map.
// The property outlook does too, but isn't run on an idea.
const DEEP_TOOLS = Object.values(ROUTE_GATES)
  .filter((g) => g.meter === "deep" && g.feature && g.feature !== "property")
  .map((g) => FEATURE_LABEL[g.feature as Feature]);

// What each meter and feature is, in plain words. Typed against the catalog, so
// adding one there fails the build here until it has a definition.
export const METER_HELP: Record<Meter, string> = {
  analysis: "A full look at any one stock, fund, currency or commodity.",
  deep: `One run of ${listJoin(DEEP_TOOLS)} on an idea, or one property outlook.`,
  chat: "A question you ask Bacon.",
  sweep: "Your brief rewritten when you ask, on top of the daily one.",
  update: "A fresh read on a name, a theme or the headlines.",
};

const FEATURE_HELP: Record<Feature, string> = {
  house_brief: "One brief a day, the same for everyone who reads it.",
  personal_brief: "Written every day from the names and themes you follow.",
  kill_watch: "Each idea says what would prove it wrong. Bacon checks for that every day.",
  email_brief: "Your brief in your inbox.",
  push_alerts: "On your iPhone, when your brief is ready or an idea breaks.",
  debate: "The strongest case for an idea and the strongest case against it.",
  personas: "The same idea, seen the way different kinds of investor would.",
  redteam: "A deliberate attempt to break an idea.",
  chain: "Who supplies whom, and who gains or loses one step along.",
  property: "Home prices in Singapore and Australia.",
};

/** Listed only once it can reach someone: a row here is a thing people pay for. */
const delivered = (f: Feature) => (f === "email_brief" ? emailEnabled() : f === "push_alerts" ? !!APP_STORE_URL : true);

// Every account starts the same way, whichever plan was picked, so each button
// says what pressing it gets you today.
const START: Record<PlanId, string> = {
  free: "Create free account",
  pro: `Try Pro for ${TRIAL_DAYS} days`,
  desk: "Start with a Pro trial",
};

// Cheapest plan first, so the table reads top-down as "what you add by upgrading".
const FEATURES = (Object.keys(FEATURE_LABEL) as Feature[])
  .map((f, i) => ({ f, i, rank: PLAN_ORDER.indexOf(cheapestPlanWith(f)) }))
  .sort((a, b) => a.rank - b.rank || a.i - b.i)
  .map((x) => x.f);

function Mark({ on }: { on: boolean }) {
  return on
    ? <span className={s.yes}><IconCheck /><span className="sr-only">Included</span></span>
    : <span className={s.no}><IconMinus /><span className="sr-only">Not included</span></span>;
}

const count = (n: number): ReactNode => (n > 0 ? n.toLocaleString("en-US") : <Mark on={false} />);

function Line({ label, help, cell }: { label: string; help?: string; cell: (id: PlanId) => ReactNode }) {
  return (
    <tr role="row">
      <th role="rowheader" scope="row">{label}{help && <small>{help}</small>}</th>
      {PLAN_ORDER.map((id) => <td role="cell" key={id}>{cell(id)}</td>)}
    </tr>
  );
}

function Group({ children }: { children: ReactNode }) {
  return <tr role="row" className={s.group}><th role="columnheader" colSpan={PLAN_ORDER.length + 1} scope="colgroup">{children}</th></tr>;
}

/** The short version, on the landing page: a card each, with what you get in a few lines. */
export function PlanCards() {
  return (
    <ul className={s.cards}>
      {PLAN_ORDER.map((id) => {
        const p = PLANS[id];
        const lines = [
          planHas(id, "personal_brief") ? "A daily brief written for you" : "The shared daily brief",
          `Follow ${p.watchlistMax} names`,
          `${p.limits.analysis} ${METER_LABEL.analysis.many} a month`,
          `${p.limits.chat} ${METER_LABEL.chat.many} a month`,
          ...(planHas(id, "kill_watch") ? ["A warning when an idea breaks"] : []),
        ];
        return (
          <li key={id} className={s.card} data-pro={id === "pro" || undefined}>
            <h3>{p.name}</h3>
            <Price id={id} />
            <ul>{lines.map((x) => <li key={x}><IconCheck />{x}</li>)}</ul>
            <Link href={SIGN_UP} className={`ui-btn ui-btn--block ui-btn--lg ${id === "pro" ? "ui-btn--primary" : ""}`}>{START[id]}</Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Both prices are in the HTML; components/marketing/IntervalSwitch hides one. */
function Price({ id, full }: { id: PlanId; full?: boolean }) {
  const { price } = PLANS[id];
  if (!price.monthly) {
    return (
      <>
        <span className={s.price}><span className={s.amount}>{formatPrice(0)}</span></span>
        <span className={s.note}>For as long as you like</span>
      </>
    );
  }
  if (!full) {
    return (
      <>
        <span className={s.price}><span className={s.amount}>{formatPrice(price.monthly)}</span> <span className={s.per}>a month</span></span>
        <span className={s.note}>or {formatPrice(price.annual)} a year</span>
      </>
    );
  }
  return (
    <>
      <span className={s.price}>
        <span className={s.amount}>
          <span className="onlyMonth">{formatPrice(price.monthly)}</span>
          <span className="onlyYear">{formatPrice(annualMonthly(id))}</span>
        </span>{" "}
        <span className={s.per}>a month</span>
      </span>
      <span className={s.note}>
        <span className="onlyMonth">Billed monthly</span>
        <span className="onlyYear">{formatPrice(price.annual)} billed yearly, saving {annualSavingPct(id)}%</span>
      </span>
    </>
  );
}

/** Everything in each plan, on /pricing. */
export function PlanTable() {
  return (
    <table role="table" className={s.table} data-full="">
      <caption className="sr-only">Everything in each plan</caption>
      <colgroup>
        <col className={s.colLabel} />
        {PLAN_ORDER.map((id) => <col key={id} />)}
      </colgroup>
      <thead role="rowgroup">
        <tr role="row" className={s.names}>
          <td role="cell" />
          {PLAN_ORDER.map((id) => <th role="columnheader" key={id} scope="col" data-pro={id === "pro" || undefined}>{PLANS[id].name}</th>)}
        </tr>
        <tr role="row" className={s.prices}>
          <td role="cell" />
          {PLAN_ORDER.map((id) => (
            <td role="cell" key={id} data-pro={id === "pro" || undefined}>
              <Price id={id} full />
              <Link href={SIGN_UP} className={`ui-btn ui-btn--block ${id === "pro" ? "ui-btn--primary" : ""} ${s.cta}`}>
                {START[id]}
              </Link>
            </td>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        <Group>Every month</Group>
        {METERS.map((k) => <Line key={k} label={cap(METER_LABEL[k].many)} help={METER_HELP[k]} cell={(id) => count(PLANS[id].limits[k])} />)}
        <Group>What you follow</Group>
        <Line label="Names" help="Stocks, funds, currencies and more." cell={(id) => count(PLANS[id].watchlistMax)} />
        <Line label="Themes" help="Subjects Bacon looks for ideas in." cell={(id) => count(PLANS[id].themesMax)} />
        <Group>What it does</Group>
        {FEATURES.filter(delivered).map((f) => <Line key={f} label={FEATURE_LABEL[f]} help={FEATURE_HELP[f]} cell={(id) => <Mark on={planHas(id, f)} />} />)}
        <Line label="The public record" help="Every graded call. No account needed." cell={() => <Mark on />} />
      </tbody>
    </table>
  );
}
