// Plan copy for the Account tab, as pure functions of GET /api/me.
//
// Kept out of the components so every state a paying member can be in —
// trial, renewing, cancelling, a failed card, comped, unmetered — has a test
// that pins its wording. A wrong "Renews" date on a billing screen costs more
// trust than any other bug on it.

import { METER_LABEL, PLANS, PLAN_ORDER, type Meter, type PlanId } from "@/lib/plans";
import type { MeState } from "@/components/app/AppContext";

export interface DateFmt {
  locale?: string;
  /** Tests pin UTC; the app uses the device zone. */
  timeZone?: string;
  now?: Date;
}

/** "Oct 16", or "Oct 16, 2027" when it isn't this year. */
export function formatDay(iso: string | null | undefined, fmt: DateFmt = {}): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = fmt.now ?? new Date();
  const yearOf = (x: Date) => Number(new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: fmt.timeZone }).format(x));
  const opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone: fmt.timeZone };
  if (yearOf(d) !== yearOf(now)) opts.year = "numeric";
  return d.toLocaleDateString(fmt.locale, opts);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Operator and fallback accounts are never metered, so meters would be noise. */
export function isUnmetered(me: MeState): boolean {
  return me.plan.source === "operator" || me.plan.source === "fallback";
}

function trialLeft(me: MeState): string {
  const days = me.trialDaysLeft ?? 0;
  return days <= 0 ? "ends today" : `${plural(days, "day", "days")} left`;
}

/** The rest of the sentence that starts with the member's email. */
export function planLine(me: MeState): string {
  const { plan } = me;
  switch (plan.source) {
    case "operator": return "the operator account";
    // The billing tables couldn't be read, so everyone is waved through. Don't
    // claim a paid plan the member never bought.
    case "fallback": return "with full access";
    case "trial": return `on a ${PLANS[plan.plan].name} trial, ${trialLeft(me)}`;
    case "subscription": return `on ${PLANS[plan.plan].name}`;
    default: return "on the Free plan";
  }
}

/** The plan's name, as the first words under "Your plan". */
export function planTitle(me: MeState): string {
  const { plan } = me;
  if (plan.source === "operator") return "Operator";
  if (plan.source === "fallback") return "Full access";
  if (plan.source === "trial") return `${PLANS[plan.plan].name} trial`;
  return PLANS[plan.plan].name;
}

export type StatusTone = "neutral" | "warn" | "neg";

/** What happens next, and when. Follows the plan's name. */
export function planStatus(me: MeState, fmt: DateFmt = {}): { text: string; tone: StatusTone } {
  const { plan } = me;
  switch (plan.source) {
    case "operator": return { text: "This account runs the desk, so no monthly limits apply.", tone: "neutral" };
    case "fallback": return { text: "Every feature is available right now, with no monthly limits.", tone: "neutral" };
    case "trial": {
      const ends = formatDay(plan.trialEndsAt, fmt);
      const days = me.trialDaysLeft ?? 0;
      if (days <= 0) return { text: "It ends today, then you move to Free.", tone: "warn" };
      return { text: ends ? `It ends ${ends}, then you move to Free.` : "When it ends you move to Free.", tone: days <= 2 ? "warn" : "neutral" };
    }
    case "subscription": {
      if (plan.status === "past_due") return { text: "Your last payment didn't go through. Update your payment method to keep it.", tone: "neg" };
      const end = formatDay(plan.periodEnd, fmt);
      const cadence = plan.interval === "year" ? "yearly" : plan.interval === "month" ? "monthly" : "";
      const billed = cadence ? `Billed ${cadence}. ` : "";
      if (plan.cancelAtPeriodEnd) return { text: end ? `Cancelled. You keep it until ${end}.` : "Cancelled. You keep it until this period ends.", tone: "warn" };
      return { text: end ? `${billed}Renews ${end}.` : `${billed}Active.`, tone: "neutral" };
    }
    default: return { text: "The shared morning brief, and a little of everything else each month.", tone: "neutral" };
  }
}

/** What each allowance buys, for someone who has never used it. */
export const METER_PLAIN: Record<Meter, string> = {
  analysis: "A full look at one name, ending in a verdict.",
  deep: "One tool that argues with an idea, like Bull vs Bear, or one property outlook.",
  chat: "Questions you ask Bacon.",
  sweep: "Your brief, rewritten when you ask.",
  update: "A fresh read on a name, a theme or the headlines.",
};

export interface MeterRow {
  meter: Meter;
  /** "Deep dives" */
  name: string;
  help: string;
  used: number;
  limit: number;
  left: number;
}

/** Meters the current plan includes, in catalog order. Zero-limit meters are left out. */
export function meterRows(me: MeState): MeterRow[] {
  if (isUnmetered(me)) return [];
  return (Object.keys(METER_LABEL) as Meter[])
    .filter((m) => (me.limits[m] ?? 0) > 0)
    .map((m) => {
      const limit = me.limits[m];
      // Usage can briefly overshoot (a refund racing a new request); never print "31 of 30".
      const used = Math.min(limit, Math.max(0, me.plan.usage[m] ?? 0));
      const { many } = METER_LABEL[m];
      return { meter: m, name: many[0].toUpperCase() + many.slice(1), help: METER_PLAIN[m], used, limit, left: limit - used };
    });
}

function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * What the next plan up adds that this plan doesn't have at all, e.g.
 * "Pro adds 20 pressure tests and 30 on-demand briefs a month." Null when every
 * meter is already included (bigger allowances are the paywall's job).
 */
export function upgradeAdds(me: MeState): string | null {
  if (isUnmetered(me)) return null;
  const idx = PLAN_ORDER.indexOf(me.plan.plan);
  const next: PlanId | undefined = PLAN_ORDER[idx + 1];
  if (!next) return null;
  const missing = (Object.keys(METER_LABEL) as Meter[]).filter((m) => (me.limits[m] ?? 0) <= 0 && PLANS[next].limits[m] > 0);
  if (!missing.length) return null;
  const parts = missing.map((m) => plural(PLANS[next].limits[m], METER_LABEL[m].one, METER_LABEL[m].many));
  return `${PLANS[next].name} adds ${joinAnd(parts)} a month.`;
}

export interface PlanActions {
  /** Main call to action. */
  primary: "upgrade" | "fix_payment" | null;
  /** Re-open the paywall to pick another tier on the channel they bought on. */
  changePlan: boolean;
  /** Stripe portal (web) or Apple's subscription page. */
  manage: boolean;
  /** StoreKit restore; iOS app only. */
  restore: boolean;
  /** Shown when the plan was bought on the other channel and can't be changed from here. */
  note: string | null;
}

/**
 * Which buttons the plan card shows. The channel matters: a web (Stripe)
 * subscriber who taps "Change plan" inside the iOS app would start a second,
 * App Store subscription — and vice versa — so each channel only manages its own.
 */
export function planActions(me: MeState, native: boolean): PlanActions {
  const { plan } = me;
  const none: PlanActions = { primary: null, changePlan: false, manage: false, restore: false, note: null };
  if (isUnmetered(me)) return none;

  if (plan.source !== "subscription") {
    return { ...none, primary: "upgrade", restore: native };
  }

  const provider = plan.provider;
  if (provider === "manual") {
    // Comped or invoiced by hand: there is no portal to send them to.
    return { ...none, note: "The Bacon team manages your plan. Email support to change it." };
  }
  const appStore = provider === "app_store";
  const sameChannel = appStore ? native : !native;
  const pastDue = plan.status === "past_due";
  return {
    primary: pastDue && (appStore || !native) ? "fix_payment" : null,
    changePlan: sameChannel && !pastDue,
    // Apple's page opens fine from the web; the Stripe portal is never linked
    // from inside the iOS app (App Store Review Guideline 3.1.1).
    manage: !pastDue && (appStore || !native),
    restore: native && appStore,
    note: sameChannel ? null
      : appStore ? "You subscribed in the iOS app. Change or cancel it in your Apple ID subscriptions."
        : "You subscribed on the web. Open Bacon in a browser to manage billing.",
  };
}
