// What a call says will happen, read from its action line. Pure, so the record's
// arithmetic can be shared with the client (lib/calls pulls in the price fetchers).

const CALLS = ["buy", "accumulate", "hold", "watch", "avoid", "sell", "trim"] as const;
export type CallAction = (typeof CALLS)[number];

// First word of the action line, whatever markdown or punctuation is around it.
// "**Buy** — catalyst tonight" → "buy". A "strong buy" is a buy.
const headOf = (action: string): string => (action || "").toLowerCase().match(/(?:strong[ -]+)?([a-z]+)/)?.[1] ?? "";

/** The call an action line makes, or null when its first word isn't one. */
export function callAction(action: string): CallAction | null {
  const head = headOf(action);
  if (head === "wat") return "watch";   // one stored row was cut short
  return CALLS.find((c) => c === head) ?? null;
}

const BULLISH = new Set(["buy", "accumulate", "proceed"]);
const BEARISH = new Set(["sell", "avoid"]);

// Direction expectation for grading; null = not a directional call (watch/hold).
// The direction is the PRICED instrument's: a Buy on USD/JPY says the pair rises.
export function expectedDirection(action: string): 1 | -1 | null {
  const head = headOf(action);
  if (BULLISH.has(head)) return 1;
  if (BEARISH.has(head)) return -1;
  // "stay" is ambiguous on the head alone: "stay away/out" is bearish, but
  // "stay long / invested / the course" is BULLISH — grading it as bearish
  // inverted the result. Disambiguate on the full phrase; ambiguous → null.
  if (head === "stay") {
    const a = (action || "").toLowerCase();
    if (/\bstay\s+(away|out|clear)\b/.test(a)) return -1;
    if (/\bstay\s+(long|invested|the\s+course|in)\b/.test(a)) return 1;
  }
  return null;
}

/** Did the price go the way the call said? Null when it said no way. */
export function wentAsCalled(action: string, movePct: number): boolean | null {
  const dir = expectedDirection(action);
  return dir == null ? null : movePct * dir > 0;
}
