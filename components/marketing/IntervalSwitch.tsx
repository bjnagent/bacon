"use client";

import { useState, type ReactNode } from "react";
import { Segmented } from "@/components/ui";
import s from "./Pricing.module.css";

type Interval = "month" | "year";

// The pricing page's only JavaScript. Both prices are already in the server
// HTML (marked .onlyMonth / .onlyYear); this flips one data attribute and CSS
// does the rest, so the table never re-renders, and without JS the yearly
// prices (the default) still read correctly.
export function IntervalSwitch({ savingPct, note, children }: { savingPct: number; note?: ReactNode; children: ReactNode }) {
  const [interval, setInterval] = useState<Interval>("year");
  return (
    <div className={s.intervals} data-interval={interval}>
      <div className={s.toggle}>
        <Segmented<Interval>
          label="Billing period"
          value={interval}
          onChange={setInterval}
          options={[
            { value: "month", label: "Pay monthly" },
            { value: "year", label: savingPct > 0 ? `Pay yearly, save ${savingPct}%` : "Pay yearly" },
          ]}
        />
        {note}
      </div>
      {children}
    </div>
  );
}
