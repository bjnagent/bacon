// What the paywall says, as pure functions of why it opened and the catalog in
// lib/plans. Every price, allowance and feature is read from there, so this
// sheet can't promise something the server doesn't enforce.

import {
  FEATURE_LABEL, METER_LABEL, PLANS, PLAN_ORDER, nextPlanFor, planHas,
  type Feature, type Meter, type PlanId,
} from "@/lib/plans";
import type { PaywallRequest } from "@/lib/client/paywall";
import { METER_PLAIN } from "@/components/account/plan";
import { APP_STORE_URL } from "@/components/marketing/site";

export type PaidPlan = Exclude<PlanId, "free">;
export const OFFERS = PLAN_ORDER.filter((p): p is PaidPlan => p !== "free");

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

const FEATURE_PLAIN: Record<Feature, string> = {
  house_brief: "The same brief for every reader.",
  personal_brief: "Written every day from the names and themes you follow.",
  kill_watch: "Checks every day whether the thing that would kill an idea has happened.",
  email_brief: "Your brief in your inbox.",
  push_alerts: "On your iPhone, when your brief is ready or an idea breaks.",
  debate: "The best case for an idea and the best case against it.",
  personas: "One idea, seen by different kinds of investor.",
  redteam: "A deliberate attempt to break an idea.",
  chain: "Who supplies whom, and who gains or loses.",
  property: "Home prices in Singapore and Australia.",
};

/** The plan to mark. Never the one they already pay for, and never a step down. */
export function suggestedPlan(req: PaywallRequest, current: PlanId): PaidPlan | null {
  const above = (p: PlanId) => PLAN_ORDER.indexOf(p) > PLAN_ORDER.indexOf(current);
  const asked = req.suggested && req.suggested !== "free" ? req.suggested : "pro";
  return above(asked) ? asked : OFFERS.find(above) ?? null;
}

/** Why the sheet opened, then what would change it. */
export function headline(req: PaywallRequest, current: PlanId, locale?: string): { title: string; body: string } {
  const plan = suggestedPlan(req, current);
  if (req.reason === "feature" && req.feature) {
    const name = PLANS[plan ?? "desk"].name;
    return { title: `${FEATURE_LABEL[req.feature]} is part of ${name}`, body: FEATURE_PLAIN[req.feature] };
  }
  if (req.reason === "limit" && req.meter) {
    const { one, many } = METER_LABEL[req.meter];
    const start = req.resetsAt ? new Date(req.resetsAt).toLocaleDateString(locale, { month: "short", day: "numeric" }) : "next month";
    const used = plan && req.limit ? `${req.limit} ${req.limit === 1 ? one : many}` : many;
    const more = plan && (plan === req.suggested || nextPlanFor(req.meter, current)) ? ` ${PLANS[plan].name} gives you ${PLANS[plan].limits[req.meter]} a month.` : "";
    return { title: `You've used this month's ${used}`, body: `You get more ${req.resetsAt ? `on ${start}` : start}.${more}` };
  }
  if (req.reason === "limit" && req.error) return { title: req.error, body: "A bigger plan has room for more." };
  return { title: "Get a brief written for you", body: "Paid plans write the daily brief around what you follow, and let you ask for more each month." };
}

/**
 * Features to list. Push needs the iPhone app. Whether email is set up is only
 * known on the server, so /pricing can list it and this sheet doesn't.
 */
const listed = () => (Object.keys(FEATURE_LABEL) as Feature[]).filter((f) => f !== "email_brief" && (f !== "push_alerts" || !!APP_STORE_URL));

export interface CompareRow { key: Meter | Feature | "names" | "themes"; label: string; help: string; cells: Record<PaidPlan, number | boolean> }

const across = <T,>(f: (p: PaidPlan) => T) => Object.fromEntries(OFFERS.map((p) => [p, f(p)])) as Record<PaidPlan, T>;

/** Where the plans differ, with the thing they came for on top. */
export function compareRows(req: PaywallRequest): CompareRow[] {
  const feature = (f: Feature): CompareRow => ({ key: f, label: FEATURE_LABEL[f], help: FEATURE_PLAIN[f], cells: across((p) => planHas(p, f)) });
  const rows: CompareRow[] = [
    ...(Object.keys(METER_LABEL) as Meter[]).map((m) => ({ key: m, label: cap(METER_LABEL[m].many), help: METER_PLAIN[m], cells: across((p) => PLANS[p].limits[m]) })),
    { key: "names", label: "Names you follow", help: "Stocks, funds, currencies and commodities.", cells: across((p) => PLANS[p].watchlistMax) },
    { key: "themes", label: "Themes", help: "Topics Bacon reads up on every day.", cells: across((p) => PLANS[p].themesMax) },
    ...listed().filter((f) => !inEvery(f) && OFFERS.some((p) => planHas(p, f))).map(feature),
  ];
  const asked = req.reason === "feature" ? req.feature : req.reason === "limit" ? req.meter : undefined;
  if (!asked) return rows;
  const at = rows.findIndex((r) => r.key === asked);
  // A feature is already explained under the headline; don't say it twice.
  const top = at >= 0 ? rows[at] : feature(asked as Feature);
  return [req.reason === "feature" ? { ...top, help: "" } : top, ...rows.filter((_, i) => i !== at)];
}

const inEvery = (f: Feature) => OFFERS.every((p) => planHas(p, f));

/** What both paid plans add to Free, minus anything the table already shows. */
export function sharedFeatures(req: PaywallRequest): { key: Feature; label: string; help: string }[] {
  return listed()
    .filter((f) => inEvery(f) && !planHas("free", f) && !(req.reason === "feature" && req.feature === f))
    .map((f) => ({ key: f, label: FEATURE_LABEL[f], help: FEATURE_PLAIN[f] }));
}
