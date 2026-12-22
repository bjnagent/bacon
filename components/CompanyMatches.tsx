"use client";

import { Plus } from "lucide-react";
import { AssetTile } from "@/components/ui";
import type { Company } from "@/lib/companies";
import s from "./CompanyMatches.module.css";

/** Companies matching what's typed in an "add a name" field, so nobody has to know the ticker. */
export function CompanyMatches({ matches, typed, onPick }: { matches: Company[]; typed: string; onPick: (c: Company) => void }) {
  const sym = typed.trim().toUpperCase();
  // The ticker they already typed needs no suggestion of itself.
  const shown = matches.filter((c) => c.symbol !== sym).slice(0, 4);
  if (!shown.length) return null;
  return (
    <ul className={s.list} aria-label="Matching companies">
      {shown.map((c) => (
        <li key={c.symbol}>
          <button type="button" className={s.row} onClick={() => onPick(c)}>
            <AssetTile symbol={c.symbol} name={c.name} size={38} />
            <span className={s.name}>{c.name}<span className="ui-ticker">{c.symbol}</span></span>
            <Plus aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
