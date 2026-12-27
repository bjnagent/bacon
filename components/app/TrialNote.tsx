"use client";

import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { MeState } from "./AppContext";
import s from "./TrialNote.module.css";

// One line at the top of Today on a phone: the last two days of the trial, and
// once after it. Bigger screens have the sidebar's countdown.

/** Whose trial this browser has seen, so its end can be told once and to them. */
const SEEN_KEY = "bacon-trial";

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "today", "tomorrow" or "in 2 days" by the reader's own calendar; null when it is further off. */
export function trialEnds(me: Pick<MeState, "plan" | "trialDaysLeft">, now = new Date()): string | null {
  if (me.plan.source !== "trial" || !me.plan.trialEndsAt || (me.trialDaysLeft ?? 9) > 2) return null;
  const days = Math.round((midnight(new Date(me.plan.trialEndsAt)) - midnight(now)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}

function sawTrial(me: MeState): boolean {
  try { return localStorage.getItem(SEEN_KEY) === me.user.id; } catch { return false; }
}

export default function TrialNote({ me, onOpen }: { me: MeState; onOpen: () => void }) {
  const { source } = me.plan;
  const [ended] = useState(() => source === "free" && sawTrial(me));
  useEffect(() => {
    try {
      if (source === "trial") localStorage.setItem(SEEN_KEY, me.user.id);
      else localStorage.removeItem(SEEN_KEY);
    } catch { /* storage blocked: the end just isn't announced */ }
  }, [source, me.user.id]);

  const when = trialEnds(me);
  if (!when && !ended) return null;
  return (
    <div className={s.wrap}>
      <button type="button" className={s.note} onClick={onOpen}>
        <span>{when ? `Trial ends ${when}, then you’re on Free.` : "Your trial has ended. You’re on Free now."}</span>
        <ChevronRight aria-hidden="true" />
      </button>
    </div>
  );
}
