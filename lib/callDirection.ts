// What a call says will happen, read from its action line. Pure, so the record's
// arithmetic can be shared with the client (lib/calls pulls in the price fetchers).

// First word of the action line, normalized. "Buy — catalyst tonight" → "buy".
export function actionHead(action: string): string {
  return (action || "").trim().split(/[\s·—-]+/)[0].toLowerCase();
}

const BULLISH = new Set(["buy", "accumulate", "proceed"]);
const BEARISH = new Set(["sell", "avoid"]);

// Direction expectation for grading; null = not a directional call (watch/hold).
// The direction is the PRICED instrument's: a Buy on USD/JPY says the pair rises.
export function expectedDirection(action: string): 1 | -1 | null {
  const head = actionHead(action);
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
