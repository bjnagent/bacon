import { formatMove, formatPrice, type MarketClock, type PriceSeries } from "@/lib/marketTypes";

/** A signed move, coloured by direction; a true minus so columns line up. */
export function Move({ value, unit = "%", className }: { value: number | null | undefined; unit?: "%" | "pt"; className?: string }) {
  const text = formatMove(value, unit);
  // Colour follows the PRINTED figure: "0.0%" is flat, whatever the raw sign.
  const cls = text.startsWith("+") ? "is-up" : text.startsWith("−") ? "is-down" : "is-flat";
  return <span className={["ui-delta", cls, className].filter(Boolean).join(" ")}>{text}</span>;
}

/** The day's move as people quote it: a yield in points, everything else in percent. */
export function DayMove({ series, className }: { series: PriceSeries; className?: string }) {
  return series.kind === "rate" ? <Move value={series.change} unit="pt" className={className} /> : <Move value={series.changePct} className={className} />;
}

/** The price itself, in the instrument's own unit. */
export function PriceText({ series, className }: { series: PriceSeries; className?: string }) {
  return <span className={["t-num", className].filter(Boolean).join(" ")}>{formatPrice(series.last, series.unit, series.decimals)}</span>;
}

/**
 * When a price is from, in words: "Live", "Friday's close", "Dec 11 close".
 * Falls back to the plain date when the series is older than the last session,
 * so a stale price can never borrow a fresh label.
 */
export function asOfLabel(series: Pick<PriceSeries, "asOf" | "live">, clock: MarketClock | null | undefined): string {
  if (series.live) return "Live";
  const day = series.asOf.slice(0, 10);
  if (clock && day === clock.lastSession) return clock.closeLabel;
  const d = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? "Last close" : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} close`;
}
