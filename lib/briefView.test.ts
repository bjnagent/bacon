import { describe, it, expect } from "vitest";
import { ideaSymbol, previewBrief, toDailyBrief, type BriefRow, type StoredItem } from "./briefView";

const item = (name: string, ticker: string, over: StoredItem = {}): StoredItem => ({
  name, ticker, cls: "Equity / Stock", horizon: "4-8 weeks", thesis: `Why ${name}.`, signals: "One | Two",
  action: "Buy — supply is short", target: "est. $10 over 4-8 weeks", checks: "Confirm: it holds. · Kill: it breaks.", ...over,
});
const row = (brief_date: string, items: StoredItem[], over: Partial<BriefRow> = {}): BriefRow => ({
  id: `row-${brief_date}`, brief_date, created_at: `${brief_date}T10:30:00Z`, intro: "Freight is tight.\nRates rose again.", caveat: "Research, not advice.", items, kill_alert: null, ...over,
});
const FRO = item("Frontline", "FRO"), CCJ = item("Cameco", "CCJ"), YEN = item("Dollar/yen", "USD/JPY", { cls: "FX / Currency pair", action: "Sell — a rise is not priced in" });

describe("toDailyBrief: one brief", () => {
  it("splits the stored shape into the fields the reader sees", () => {
    const b = toDailyBrief(row("2026-12-22", [FRO]));
    expect(b).toMatchObject({ id: "row-2026-12-22", briefDate: "2026-12-22", generatedAt: "2026-12-22T10:30:00Z", headline: "Freight is tight", read: "Rates rose again.", caveat: "Research, not advice.", changes: null });
    expect(b.items[0]).toEqual({
      id: "2026-12-22-fro", name: "Frontline", symbol: "FRO", ticker: "FRO", cls: "Equity / Stock", horizon: "4-8 weeks",
      verb: "Buy", hook: "Supply is short", thesis: "Why Frontline.", signals: ["One", "Two"], target: "est. $10 over 4-8 weeks",
      confirm: "it holds.", kill: "it breaks.", status: "new", firstFlagged: "2026-12-22", run: 1,
    });
  });

  it("shows the brief of Dec 23 without its asides, and oil as oil", () => {
    const b = toDailyBrief(row("2026-12-23", [{ ...FRO, name: "Oil producers (WTI)", ticker: "CL=F", cls: "Commodity" }], {
      intro: "Middle East shipping fears push oil up again on Tuesday.\nOil rose on Tuesday, with Brent up 3.6 percent to $93.90, as shipping security worries grew. Standing copper and energy Watch calls lack confirmation, and gold miners remain the steadiest case. Nothing new converged on construction.",
    }));
    expect(b.headline).toBe("Middle East shipping fears push oil up again on Tuesday");
    expect(b.read).toBe("Oil rose on Tuesday, with Brent up 3.6 percent to $93.90, as shipping security worries grew.");
    expect(b.items[0]).toMatchObject({ name: "WTI crude", symbol: "CL=F" });
  });
  it("prints a ticker that leads back to the same instrument", () => {
    const show = (ticker: string, cls: string, name = "X") => { const i = toDailyBrief(row("2026-12-22", [item(name, ticker, { cls })])).items[0]; return [i.ticker, i.symbol]; };
    expect(show("HG", "Commodity", "Copper")).toEqual(["HG=F", "HG=F"]);      // bare HG alone is an insurer
    expect(show("CL (WTI)", "Commodity", "Crude oil")).toEqual(["CL=F", "CL=F"]);
    expect(show("USD/JPY", "FX / Currency pair")).toEqual(["USD/JPY", "JPY=X"]);
    expect(show("BTC", "Crypto", "Bitcoin")).toEqual(["BTC", "BTC-USD"]);
    expect(show("GLD — desk's gold theme", "ETF / Fund")).toEqual(["GLD", "GLD"]);
    expect(show("—", "Equity / Stock")).toEqual(["", null]);
    expect(show("CIFR / HUT", "Equity / Stock")).toEqual(["CIFR / HUT", null]);
    expect(show("AI-infrastructure crowding — SELL / underweight high-multipl", "Equity / Stock")).toEqual(["", null]);
  });

  it("drops blank, cut-off, filler and repeated items", () => {
    const b = toDailyBrief(row("2026-12-22", [
      FRO, item("Frontline plc", "FRO"), item("Exxon", "XOM", { thesis: "Included as a negative control." }),
      item("", "", { thesis: "", action: "", checks: "", signals: "" }), item("Half", "HLF", { action: "", checks: "" }),
    ]));
    expect(b.items.map((i) => i.name)).toEqual(["Frontline"]);
  });

  it("drops a last item whose kill line was cut, but only when the brief never reached its caveat", () => {
    const cut = item("Cameco", "CCJ", { checks: "Confirm: it holds. · Kill: the 10-year clo" });
    expect(toDailyBrief(row("2026-12-10", [FRO, cut], { caveat: "" })).items).toHaveLength(1);
    expect(toDailyBrief(row("2026-12-10", [FRO, cut])).items).toHaveLength(2);
  });

  it("cleans a leaked draft out of the intro", () => {
    const b = toDailyBrief(row("2026-12-10", [FRO], { intro: "Signals point to metals.\n\nI'll run a few targeted searches to verify this.\n===INTRO===\nSignals point to metals. Copper is short." }));
    expect(b).toMatchObject({ headline: "Signals point to metals", read: "Copper is short." });
  });

  it("only includes entry, stop and size when asked for the account's own levels", () => {
    const r = row("2026-12-22", [item("Frontline", "FRO", { entry: "22-23", stop: "19", size: "3%" })]);
    expect(toDailyBrief(r).items[0]).toMatchObject({ entry: "22-23", stop: "19", size: "3%" });
    const shared = JSON.stringify(toDailyBrief(r, [], { levels: false }));
    expect(shared).not.toMatch(/"(entry|stop|size)"/);
  });

  it("survives junk in the jsonb columns", () => {
    expect(toDailyBrief({ brief_date: "2026-12-22", items: "oops", kill_alert: 3 }).items).toEqual([]);
    expect(toDailyBrief({ brief_date: "2026-12-22", items: [null, 4, { name: "x" }] }).items).toEqual([]);
  });
});

describe("toDailyBrief: against the briefs before it", () => {
  const history = [
    row("2026-12-21", [FRO, CCJ, YEN], { kill_alert: { items: [{ name: "Dollar/yen", ticker: "USD/JPY", why: "The Bank of Japan held rates." }] } }),
    // Same pair, other spelling; same company, other name.
    row("2026-12-18", [item("Frontline plc (FRO)", "FRO"), { ...YEN, ticker: "USDJPY", name: "Yen carry" }]),
    row("2026-12-17", [FRO]),
    row("2026-12-16", [CCJ]),
    row("2026-12-15", [FRO]),
  ];
  const today = row("2026-12-22", [FRO, item("Copper", "HG=F", { cls: "Commodity" }), { ...CCJ, action: "Watch — price ran ahead" }]);

  it("says how long each idea has stood without a break", () => {
    const [fro, copper, ccj] = toDailyBrief(today, history).items;
    expect(fro).toMatchObject({ status: "standing", run: 4, firstFlagged: "2026-12-17" });   // the 16th breaks the older run
    expect(copper).toMatchObject({ status: "new", run: 1, firstFlagged: "2026-12-22" });
    expect(ccj).toMatchObject({ status: "changed", prevVerb: "Buy", verb: "Watch", run: 2, firstFlagged: "2026-12-21" });
    expect(fro.prevVerb).toBeUndefined();
  });

  it("counts new and standing, and lists what was let go and what was killed", () => {
    expect(toDailyBrief(today, history).changes).toEqual({
      since: "2026-12-21", newCount: 1, standingCount: 1,
      dropped: [{ name: "Dollar/yen", ticker: "USD/JPY", symbol: "JPY=X", verb: "Sell", firstFlagged: "2026-12-18" }],
      killed: [{ ticker: "USD/JPY", symbol: "JPY=X", why: "The Bank of Japan held rates." }],
    });
  });

  it("still says so when an idea in the only brief there is has gone wrong", () => {
    const first = { ...row("2026-12-22", [FRO, CCJ]), kill_alert: { items: [{ ticker: "CCJ", name: "Cameco", why: "The Senate dropped the bill." }] } };
    expect(toDailyBrief(first).changes).toMatchObject({ since: null, killed: [{ symbol: "CCJ", why: "The Senate dropped the bill." }] });
  });

  it("doesn't depend on row order, and ignores this brief and later ones", () => {
    const shuffled = [row("2026-12-23", [YEN]), history[3], today, history[1], history[0], history[4], history[2]];
    expect(toDailyBrief(today, shuffled)).toEqual(toDailyBrief(today, history));
  });

  it("compares with nothing more than two weeks older", () => {
    const b = toDailyBrief(today, [row("2026-12-01", [FRO])]);
    expect(b.changes).toBeNull();
    expect(b.items[0].status).toBe("new");
  });

  it("matches ideas without a symbol by name", () => {
    const group = (name: string) => item(name, "—");
    const b = toDailyBrief(row("2026-12-22", [group("Community banks")]), [row("2026-12-21", [group("Community banks (insider buying)")])]);
    expect(b.items[0]).toMatchObject({ symbol: null, status: "standing", run: 2 });
  });
});

describe("previewBrief", () => {
  const FULL = `I'll run a few searches first.
===HEADLINE===
Freight is tight.
===READ===
Tanker rates rose for a third week.
@@OPP@@
name: Frontline
ticker: FRO
class: Equity
horizon: 4-8 weeks
thesis: Longer routes tie up ships.
signals: Rates near $92,000 on Dec 21 | Two directors bought in December
action: Buy — rates are rising
target: est. $26 over 4-8 weeks
confirm: Rates hold above $80,000.
kill: Rates fall below $55,000.
@@OPP@@
name: Copper
ticker: HG=F
class: Commodity
thesis: Mine supply is slip`;

  it("is null until there is something to show", () => {
    expect(previewBrief("")).toBeNull();
    expect(previewBrief("I'll run a few targeted searches to verify this.")).toBeNull();
    expect(previewBrief("===HEADL")).toBeNull();
  });
  it("shows the item still being written, with the fields it has", () => {
    const b = previewBrief(FULL)!;
    expect(b).toMatchObject({ headline: "Freight is tight", read: "Tanker rates rose for a third week.", briefDate: null, changes: null, id: null });
    expect(b.items.map((i) => i.id)).toEqual(["stream-0", "stream-1"]);
    expect(b.items[1]).toMatchObject({ name: "Copper", symbol: "HG=F", thesis: "Mine supply is slip", verb: "", kill: "", status: "new", run: 1, firstFlagged: "" });
  });
  it("never shows a marker or a half-written label, wherever the stream stops", () => {
    for (let n = 1; n <= FULL.length; n++) {
      const b = previewBrief(FULL.slice(0, n));
      const text = JSON.stringify([b?.headline, b?.read, b?.items.map((i) => [i.name, i.ticker, i.thesis, i.hook, i.signals, i.confirm, i.kill])]);
      expect(text, `at ${n}`).not.toMatch(/===|@@|\b(?:horizon|thesis|signals|action|confirm|kill):|searches/);
    }
  });
});

describe("ideaSymbol", () => {
  it("takes the instrument, then the ticker, then the name", () => {
    expect(ideaSymbol({ symbol: "JPY=X", ticker: "USD/JPY", name: "Dollar/yen" })).toBe("JPY=X");
    expect(ideaSymbol({ symbol: null, ticker: "CIFR / HUT", name: "Miners" })).toBe("CIFR / HUT");
    expect(ideaSymbol({ symbol: null, ticker: "", name: "Community banks" })).toBe("Community banks");
  });
});
