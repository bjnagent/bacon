"use client";

import { useApp } from "@/components/app/AppContext";
import { openPaywall } from "@/lib/client/paywall";
import s from "./Watchlist.module.css";

/** Stands where a button that costs a refresh would be, once the month's are gone. */
export default function OutOfRefreshes() {
  const plan = useApp().me?.plan;
  return (
    <p className={s.none}>
      No refreshes left this month.{" "}
      <button type="button" className={s.inline} onClick={() => openPaywall({ reason: "limit", meter: "update", plan: plan?.plan, suggested: plan?.plan === "pro" ? "desk" : "pro", resetsAt: plan?.resetsAt })}>
        See plans
      </button>
    </p>
  );
}
