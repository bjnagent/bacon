// Pure helpers for the onboarding flow, kept out of the component so they can
// be tested without a browser.

export interface Name { sym: string; cls: string; name: string }

// Widely followed names across asset classes: a quick way to start, not a
// suggestion of what to buy (no ranking, no commentary, and the UI says so).
export const STARTERS: Name[] = [
  { sym: "AAPL", name: "Apple", cls: "Equity / Stock" },
  { sym: "MSFT", name: "Microsoft", cls: "Equity / Stock" },
  { sym: "NVDA", name: "Nvidia", cls: "Equity / Stock" },
  { sym: "AMZN", name: "Amazon", cls: "Equity / Stock" },
  { sym: "GOOGL", name: "Alphabet", cls: "Equity / Stock" },
  { sym: "TSLA", name: "Tesla", cls: "Equity / Stock" },
  { sym: "SPY", name: "S&P 500", cls: "ETF / Fund" },
  { sym: "QQQ", name: "Nasdaq 100", cls: "ETF / Fund" },
  { sym: "GLD", name: "Gold", cls: "ETF / Fund" },
  { sym: "BTC-USD", name: "Bitcoin", cls: "Crypto" },
];

/** Best guess at the asset class from the symbol's shape (the server maps it again). */
export function guessClass(sym: string): string {
  if (sym.endsWith("=X")) return "FX / Currency pair";
  if (/-(USD|USDT|EUR|GBP)$/.test(sym)) return "Crypto";
  return STARTERS.find((n) => n.sym === sym)?.cls ?? "Equity / Stock";
}

const statusOf = (e: unknown): number | null =>
  e && typeof e === "object" && typeof (e as { status?: unknown }).status === "number" ? (e as { status: number }).status : null;

/**
 * What is saved, by key, with the id to delete it by. Null for something that
 * was there before this visit: it isn't ours to remove.
 */
export type Saved = Map<string, string | null>;

/**
 * Make the account match what is picked: first remove what was saved here and
 * has since been unticked (which also frees room on the plan), then add what is
 * new. 409 means it's already there (counts as saved); 402 means the plan's cap,
 * so stop adding and report it; anything else stops with the error so the person
 * can retry.
 */
export async function savePicks<T>(picks: T[], saved: Saved, io: {
  key: (item: T) => string;
  add: (item: T) => Promise<string | null>;
  remove: (id: string) => Promise<unknown>;
}): Promise<{ limit: string | null; error: string | null }> {
  const wanted = new Set(picks.map(io.key));
  try {
    for (const [key, id] of [...saved]) {
      if (wanted.has(key) || !id) continue;
      await io.remove(id);
      saved.delete(key);
    }
    for (const item of picks) {
      const key = io.key(item);
      if (saved.has(key)) continue;
      try { saved.set(key, await io.add(item)); }
      catch (e) {
        if (statusOf(e) !== 409) throw e;
        saved.set(key, null);
      }
    }
  } catch (e) {
    if (statusOf(e) === 402) return { limit: e instanceof Error ? e.message : "You've reached your plan's limit.", error: null };
    return { limit: null, error: e instanceof Error ? e.message : "Something went wrong. Please try again." };
  }
  return { limit: null, error: null };
}
