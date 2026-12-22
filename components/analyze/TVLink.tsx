"use client";

import type { MouseEvent } from "react";
import { ArrowUpRight, LineChart } from "lucide-react";
import { isNative, openExternal } from "@/lib/native";
import s from "./TVLink.module.css";

/** How TradingView spells the indices we price. */
const INDEX: Record<string, string> = {
  "^GSPC": "SPX", "^NDX": "NDX", "^IXIC": "IXIC", "^DJI": "DJI", "^RUT": "RUT", "^VIX": "VIX", "^SOX": "SOX",
  "^N225": "NI225", "^HSI": "HSI", "^TNX": "US10Y", "^TYX": "US30Y", "^FVX": "US05Y",
};
/** Listings outside the US are addressed by exchange. */
const VENUE: Record<string, string> = {
  T: "TSE", HK: "HKEX", L: "LSE", TO: "TSX", AX: "ASX", DE: "XETR", PA: "EURONEXT", AS: "EURONEXT", KS: "KRX", NS: "NSE",
};

/**
 * The symbol as TradingView spells it: upper-case, no spaces, no pair slash.
 * Also reads the provider symbols prices are filed under ("HG=F", "JPY=X").
 */
export function toTVSymbol(sym: string | null | undefined): string {
  const t = String(sym ?? "").trim().toUpperCase().replace(/\s+/g, "").replace(/\//g, "");
  if (t.startsWith("^")) return INDEX[t] ?? t.slice(1);
  let m = t.match(/^([A-Z0-9]{1,4})=F$/);
  if (m) return `${m[1]}1!`;
  m = t.match(/^([A-Z]{3})([A-Z]{3})?=X$/);
  if (m) return m[2] ? m[1] + m[2] : `USD${m[1]}`;
  m = t.match(/^([A-Z0-9]+)-(USD|EUR|GBP)$/);
  if (m) return m[1] + m[2];
  m = t.match(/^([A-Z0-9]+)\.([A-Z]{1,2})$/);
  if (m && VENUE[m[2]]) return `${VENUE[m[2]]}-${m[2] === "HK" ? m[1].replace(/^0+/, "") : m[1]}`;
  return t;
}

// A deep link to the symbol's chart on tradingview.com — the attribution stays
// in the link's name and destination. In the iOS app it opens in the in-app
// browser so the member doesn't lose their place.
export default function TVLink({ sym, label, square, plain }: {
  sym?: string;
  label?: boolean;
  square?: boolean;
  /** A quiet sentence-style link, for under a chart of our own. */
  plain?: boolean;
}) {
  const t = toTVSymbol(sym);
  if (!t) return null;
  const url = `https://www.tradingview.com/symbols/${encodeURIComponent(t)}/`;
  const name = `Open the ${t} chart on TradingView`;
  const onClick = (e: MouseEvent) => {
    e.stopPropagation();
    if (isNative()) { e.preventDefault(); openExternal(url); }
  };
  if (plain) {
    return (
      <a className={s.plain} href={url} target="_blank" rel="noopener noreferrer" onClick={onClick}>
        Open in TradingView<ArrowUpRight aria-hidden="true" />
      </a>
    );
  }
  if (square) {
    return (
      <a className={`ui-iconbtn ${s.square}`} href={url} target="_blank" rel="noopener noreferrer" aria-label={name} title={name} onClick={onClick}>
        <LineChart aria-hidden="true" />
      </a>
    );
  }
  return (
    <a className={s.link} href={url} target="_blank" rel="noopener noreferrer" title={name} aria-label={label === false ? name : undefined} onClick={onClick}>
      <LineChart aria-hidden="true" />
      {label !== false && <span>Chart</span>}
    </a>
  );
}
