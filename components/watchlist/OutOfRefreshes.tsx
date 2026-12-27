"use client";

import { useApp } from "@/components/app/AppContext";
import { openPaywall } from "@/lib/client/paywall";
import { METER_LABEL, type Meter } from "@/lib/plans";
import s from "./Watchlist.module.css";

/** Stands where a button that costs a refresh would be, once the month's are gone. */
export default function OutOfRefreshes({ meter = "update" }: { meter?: Meter }) {
  const plan = useApp().me?.plan;
  return (
    <p className={s.none}>
      No {METER_LABEL[meter].many} left this month.{" "}
      <button type="button" className={s.inline} onClick={() => openPaywall({ reason: "limit", meter, plan: plan?.plan, suggested: plan?.plan === "pro" ? "desk" : "pro", resetsAt: plan?.resetsAt })}>
        See plans
      </button>
    </p>
  );
}
