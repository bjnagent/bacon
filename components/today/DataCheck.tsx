"use client";

import { useMemo } from "react";
import { auditFigures } from "@/lib/verify";
import type { Idea } from "@/lib/marketTypes";
import s from "./Today.module.css";

/**
 * The verification gate, surfaced: every hard figure across today's ideas that
 * neither cites a source nor declares itself an estimate. Only appears when
 * there is something to check — a permanent "all clear" would train people to
 * scroll past it on the day it matters.
 */
export default function DataCheck({ items }: { items: Idea[] }) {
  const check = useMemo(() => auditFigures(items.map((o) => `${o.thesis} ${o.signals.join("; ")}`).join(" \n ")), [items]);
  const n = check.flagged.length;
  if (!n) return null;
  return (
    <details className={s.dc}>
      <summary>{n} of {check.total} figures in today’s ideas {n === 1 ? "doesn’t" : "don’t"} name a source. Check {n === 1 ? "it" : "them"} before you act.</summary>
      <ul>{check.flagged.map((f, i) => <li key={i}><strong>{f.figure}</strong>: {f.snippet}</li>)}</ul>
    </details>
  );
}
