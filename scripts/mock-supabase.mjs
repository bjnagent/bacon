#!/usr/bin/env node
// A stand-in for Supabase (Auth + PostgREST + RPC) with fixture data, so the
// signed-in app can be run, screenshotted and click-tested locally without a
// real project, keys, or touching production.
//
//   node scripts/mock-supabase.mjs            # listens on :54321
//   NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=mock npm run dev
//
// Then sign in by setting the cookie printed at startup (scripts/shoot.mjs does
// this for you). Fixtures are DEV DATA ONLY — illustrative, not market facts.
//
// Flags (env):
//   MOCK_PLAN=free|pro|desk|trial (default trial)  — what my_plan_state returns
//   MOCK_EMPTY=1                                    — a brand-new account (no rows)

import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.env.MOCK_PORT || 54321);
const PLAN = process.env.MOCK_PLAN || "trial";
const EMPTY = process.env.MOCK_EMPTY === "1";
const USER_ID = "00000000-0000-4000-8000-000000000001";
const EMAIL = "demo@bacon.test";
const now = Date.now();
const iso = (msAgo = 0) => new Date(now - msAgo).toISOString();
const day = 86_400_000;
const hr = 3_600_000;

const user = {
  id: USER_ID, aud: "authenticated", role: "authenticated", email: EMAIL,
  email_confirmed_at: iso(30 * day), app_metadata: { provider: "email" }, user_metadata: {},
  created_at: iso(PLAN === "trial" ? 2 * day : 60 * day), updated_at: iso(),
};

function b64url(s) { return Buffer.from(s).toString("base64url"); }
function jwt(payload) {
  const h = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", "mock-secret").update(`${h}.${p}`).digest("base64url");
  return `${h}.${p}.${sig}`;
}
const exp = Math.floor(now / 1000) + 30 * 24 * 3600;
const accessToken = jwt({ sub: USER_ID, email: EMAIL, role: "authenticated", aud: "authenticated", exp, iat: Math.floor(now / 1000) });
const session = { access_token: accessToken, token_type: "bearer", expires_in: 30 * 24 * 3600, expires_at: exp, refresh_token: "mock-refresh", user };

// ---------------------------------------------------------------- prices
//
// DEV FIXTURES. A seeded random walk per symbol, ending near a plausible level
// on the last finished weekday. Nothing here is a real price; the point is that
// charts, "since flagged" moves and graded calls all come from ONE set of
// numbers, so the screens agree with each other the way they do in production.
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (d) => Date.parse(`${d}T00:00:00Z`);
const isWeekend = (d) => [0, 6].includes(new Date(dayMs(d)).getUTCDay());
const nyParts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(now)).map((x) => [x.type, x.value]));
const nyToday = `${nyParts.year}-${nyParts.month}-${nyParts.day}`;
const nyMinute = Number(nyParts.hour) * 60 + Number(nyParts.minute);
const prevWeekday = (d) => { let t = ymd(dayMs(d) - day); while (isWeekend(t)) t = ymd(dayMs(t) - day); return t; };
// Full NYSE closures in the window these fixtures cover.
const HOLIDAYS = new Set(["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26"]);
const lastWeekday = (closeMinute) => (!isWeekend(nyToday) && nyMinute >= closeMinute ? nyToday : prevWeekday(nyToday));
const lastSession = (() => { let d = lastWeekday(16 * 60 + 20); while (HOLIDAYS.has(d)) d = prevWeekday(d); return d; })();

function rng(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

// symbol: [last, daily vol %, drift over the window %, decimals]
const LEVELS = {
  "^GSPC": [6948.2, 0.8, 14, 2], "^NDX": [25610.4, 1.1, 18, 2], "^TNX": [4.13, 1.3, -6, 3], "^VIX": [15.9, 5.5, -8, 2], "^RUT": [2536.7, 1.3, 11, 2], "GC=F": [4318.6, 1.1, 42, 1], "BZ=F": [63.4, 1.9, -12, 2],
  "HG=F": [5.31, 1.4, 21, 4], "JPY=X": [155.8, 0.55, 2, 3], "BTC-USD": [90450, 2.3, -4, 2], "CL=F": [59.7, 2.0, -13, 2], "NG=F": [4.02, 3.4, 16, 3], "SI=F": [61.2, 2.0, 70, 2],
  "EURUSD=X": [1.1718, 0.45, 9, 4], "GBPUSD=X": [1.3384, 0.45, 5, 4], "DX=F": [98.6, 0.4, -7, 2], "ETH-USD": [3040, 3.2, -8, 2], "SOL-USD": [128, 4, -20, 2],
  SPY: [692.4, 0.8, 14, 2], QQQ: [622.1, 1.1, 18, 2], IWM: [251.7, 1.3, 11, 2], DIA: [484.3, 0.8, 12, 2], TLT: [88.4, 0.8, -1, 2], GLD: [397.2, 1.1, 42, 2], SLV: [55.6, 2.0, 68, 2], GDX: [87.9, 2.3, 96, 2],
  URA: [47.6, 2.4, 55, 2], SMH: [361.5, 2.0, 40, 2], XLE: [45.1, 1.2, 3, 2], USO: [70.2, 1.9, -9, 2], KRE: [66.3, 1.6, 8, 2],
  NVDA: [183.7, 2.2, 32, 2], MSFT: [485.2, 1.3, 12, 2], AAPL: [272.6, 1.4, 9, 2], AMZN: [228.4, 1.7, 5, 2], GOOGL: [309.8, 1.7, 58, 2], META: [661.3, 1.9, 8, 2], TSLA: [482.1, 3.2, 14, 2], AMD: [214.8, 3.0, 60, 2],
  AVGO: [341.2, 2.6, 45, 2], TSM: [296.3, 2.0, 44, 2], MU: [265.4, 3.1, 150, 2], INTC: [36.8, 3.2, 74, 2], PLTR: [193.4, 3.2, 90, 2], CCJ: [91.7, 2.8, 66, 2], FRO: [23.4, 2.3, 48, 2], DHT: [12.9, 2.0, 30, 2],
  NWFL: [29.6, 1.5, 12, 2], FCX: [48.9, 2.3, 22, 2], EQT: [54.8, 2.1, 18, 2], XOM: [116.9, 1.3, 7, 2], BA: [213.5, 2.0, 16, 2], JPM: [316.7, 1.4, 30, 2], CF: [77.8, 1.8, -9, 2], LMT: [478.2, 1.4, -2, 2],
  NFLX: [94.6, 1.9, 4, 2], "BRK-B": [502.3, 0.9, 7, 2], T: [24.4, 1.2, 6, 2], TMUS: [198.6, 1.3, -10, 2], CIFR: [15.9, 6, 190, 2], HUT: [45.2, 6, 110, 2], VST: [171.4, 3.0, 25, 2], ACMR: [36.4, 3.6, 130, 2],
  "7203.T": [3362, 1.5, 14, 1], "0700.HK": [612.5, 1.7, 38, 2],
};
const BARS = 262;
function walk(symbol) {
  const [last, vol, drift, dp] = LEVELS[symbol];
  const r = rng(symbol), daily = /-USD$/.test(symbol), fxOrFuture = /=[XF]$/.test(symbol), foreign = /\.(T|HK)$/.test(symbol);
  let d = daily ? ymd(now - day) : fxOrFuture ? lastWeekday(17 * 60 + 20) : foreign ? prevWeekday(nyToday) : lastSession;
  const bars = [];
  // A bounded pull toward the drift line keeps a year of noise ending at `last`
  // without a kink: log-price = line + a mean-reverting deviation.
  let dev = 0;
  for (let i = 0; i < BARS; i++) {
    const line = Math.log(last) - Math.log(1 + drift / 100) * (i / BARS);
    bars.push({ date: d, close: Number(Math.exp(line + dev).toFixed(dp)) });
    dev = dev * 0.985 + (gauss(r) * vol) / 100;
    do { d = ymd(dayMs(d) - day); } while (!daily && (isWeekend(d) || (!fxOrFuture && !foreign && HOLIDAYS.has(d))));
  }
  return bars;   // newest first, as the app stores them
}
const SERIES = Object.fromEntries(Object.keys(LEVELS).map((sym) => [sym, walk(sym)]));

// ---------------------------------------------------------------- fixtures
//
// DEV FIXTURES, shaped like production rows: the same fields, lengths and tone.
// The names are real companies so the screens look right; the claims about them
// are invented. Every price or move quoted in the text is read from SERIES, so
// a sentence never disagrees with the chart beside it.
const id = () => crypto.randomUUID();
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dl = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const idxAt = (sym, d) => SERIES[sym].findIndex((b) => b.date <= d);
const closeOn = (sym, d) => SERIES[sym][idxAt(sym, d)]?.close;
const moveTo = (sym, d, n) => { const i = idxAt(sym, d); return (SERIES[sym][i].close / SERIES[sym][i + n].close - 1) * 100; };
const money = (n) => (n >= 1000 ? Math.round(n).toLocaleString("en-US") : n.toFixed(2));
const moved = (sym, d, n = 1) => { const m = moveTo(sym, d, n); return `${m >= 0 ? "up" : "down"} ${Math.abs(m).toFixed(1)}%`; };
const est = (sym, d, pct, over, unit = "$") => `est. ${unit}${money(closeOn(sym, d) * (1 + pct / 100))} over ${over}`;

// The desk's ideas. Each is written from the last session before the brief (`a`).
const IDEAS = {
  FRO: { name: "Frontline", ticker: "FRO", cls: "Equity / Stock", horizon: "4-8 weeks", action: "Accumulate — tanker rates are rising into winter",
    thesis: "Sanctions keep pushing crude onto longer routes, and few new supertankers arrive before 2027. Frontline rents most of its fleet at daily rates, so higher rates reach profit within a quarter.",
    signals: (a) => `Supertanker day rates near $92,000 in the week to ${dl(a)}, per Clarksons | Shares ${moved("FRO", a, 5)} over the five sessions to ${dl(a)} | Two directors bought stock in Form 4 filings this month`,
    target: (a) => est("FRO", a, 12, "4-8 weeks"), confirm: "Day rates hold above $80,000 through mid-January.", kill: "Day rates fall below $55,000, or shares close under $20." },
  GDX: { name: "Gold miners", ticker: "GDX", cls: "ETF / Fund", horizon: "1-3 months", action: "Accumulate — miners still lag the gold price",
    thesis: "Miners' costs are rising slower than the gold price, so margins should widen again in fourth-quarter results. The group has not caught up with the metal.",
    signals: (a) => `Gold at $${money(closeOn("GC=F", a))} on ${dl(a)}, ${moved("GC=F", a, 21)} over the past month | GDX ${moved("GDX", a, 21)} over the same month | Central banks bought 53 tonnes in October, per the World Gold Council`,
    target: (a) => est("GDX", a, 10, "1-3 months"), confirm: "Two large miners guide 2027 costs flat or lower.", kill: "Gold closes below $4,000." },
  HG: { name: "Copper", ticker: "HG=F", cls: "Commodity", horizon: "2-3 months", action: "Buy — mine supply keeps slipping",
    thesis: "Two large mines cut 2027 output guidance while grid spending keeps growing. Warehouse stocks are thin outside the US, so a small shortfall moves the price.",
    signals: (a) => `Copper at $${money(closeOn("HG=F", a))} a pound on ${dl(a)}, ${moved("HG=F", a, 1)} on the session | LME warehouse stocks down 4% in the week to ${dl(a)} | Codelco cut 2027 guidance on Dec 18, per Reuters`,
    target: (a) => est("HG=F", a, 9, "2-3 months"), confirm: "LME stocks fall for four more weeks.", kill: "China's January factory survey drops below 49." },
  NWFL: { name: "Norwood Financial", ticker: "NWFL", cls: "Equity / Stock", horizon: "2-3 months", action: "Buy — insiders are buying a cheap bank",
    thesis: "A small Pennsylvania bank trades near book value while its deposit costs fall. Five insiders bought in the open market, which is rare at a bank this size.",
    signals: (a) => `Five open-market purchases in Form 4 filings between Dec 8 and ${dl(a)} | Deposit costs fell to 2.1% in the third quarter, from 2.4% | Regional bank ETF KRE ${moved("KRE", a, 5)} over the five sessions to ${dl(a)}`,
    target: (a) => est("NWFL", a, 11, "2-3 months"), confirm: "January results show loan margins rising again.", kill: "Bad loans rise above 1% of the book." },
  EQT: { name: "EQT", ticker: "EQT", cls: "Equity / Stock", horizon: "4-8 weeks", action: "Buy — cold weather meets export demand",
    thesis: "New export terminals are absorbing record volumes of gas just as forecasts turn colder. EQT is the largest US producer with little of its output pre-sold.",
    signals: (a) => `Natural gas at $${money(closeOn("NG=F", a))} on ${dl(a)}, ${moved("NG=F", a, 5)} over five sessions | Export terminal flows hit a record 18.4 bcf a day in the week to Dec 18 | Storage drew more than expected on Dec 17, per the EIA`,
    target: (a) => est("EQT", a, 10, "4-8 weeks"), confirm: "Two more weekly storage reports show larger draws than usual.", kill: "The mid-January forecast turns warmer than normal." },
  CCJ: { name: "Cameco", ticker: "CCJ", cls: "Equity / Stock", horizon: "2-4 months", action: "Accumulate — utilities are signing longer contracts",
    thesis: "Power companies are locking in uranium at higher prices for longer. Cameco has uncommitted supply to sell into that, and new mines are years away.",
    signals: (a) => `Long-term uranium price at $87 a pound at the end of November, a 17-year high | Shares ${moved("CCJ", a, 21)} over the month to ${dl(a)} | Two US utilities announced ten-year supply deals in December`,
    target: (a) => est("CCJ", a, 14, "2-4 months"), confirm: "The long-term price rises again at the end of December.", kill: "Kazakhstan raises its 2027 output target." },
  JPY: { name: "Dollar/yen", ticker: "USD/JPY", cls: "FX / Currency pair", horizon: "4-6 weeks", action: "Sell — a December rate rise is not priced in",
    thesis: "Japanese wages are rising fast enough for the central bank to move, and funds hold a large bet against the yen. A surprise would force them to buy it back.",
    signals: (a) => `Dollar/yen at ${money(closeOn("JPY=X", a))} on ${dl(a)}, ${moved("JPY=X", a, 5)} over five sessions | Japan's October wages grew 2.6% from a year earlier | Prediction markets put a December rise at 41% on ${dl(a)}`,
    target: (a) => est("JPY=X", a, -4, "4-6 weeks", ""), confirm: "Governor Ueda signals a move before the meeting.", kill: "The Bank of Japan holds rates at its December meeting." },
  FCX: { name: "Freeport-McMoRan", ticker: "FCX", cls: "Equity / Stock", horizon: "2-3 months", action: "Watch — waiting on the Indonesian restart",
    thesis: "Freeport earns more than any large US miner when copper rises, but its Grasberg mine is still running below capacity. The restart date decides the first half.",
    signals: (a) => `Shares ${moved("FCX", a, 5)} over the five sessions to ${dl(a)} | Copper ${moved("HG=F", a, 21)} over the same month | Management guided to a phased Grasberg restart from the second quarter`,
    target: (a) => est("FCX", a, 12, "2-3 months"), confirm: "The company confirms an April restart.", kill: "The restart slips past June." },
  VST: { name: "Vistra", ticker: "VST", cls: "Equity / Stock", horizon: "2-3 months", action: "Watch — a data-centre deal would re-price it",
    thesis: "Vistra owns nuclear plants that data centres want to buy power from directly. A signed contract would replace volatile market prices with a fixed one.",
    signals: (a) => `Shares ${moved("VST", a, 21)} over the month to ${dl(a)} | A peer signed a 20-year nuclear contract on Dec 3 | Texas power demand forecast raised on Dec 9, per ERCOT`,
    target: (a) => est("VST", a, 13, "2-3 months"), confirm: "A long-term contract is announced.", kill: "Regulators block a similar deal at a peer." },
  MU: { name: "Micron", ticker: "MU", cls: "Equity / Stock", horizon: "4-6 weeks", action: "Buy — memory prices are still climbing",
    thesis: "Memory chips for AI servers are sold out through next year, which lifts prices for ordinary memory too. Micron's results this month should show it.",
    signals: (a) => `Contract memory prices rose 19% in the fourth quarter, per TrendForce | Shares ${moved("MU", a, 5)} over the five sessions to ${dl(a)} | Samsung said on Dec 8 that its 2026 supply is sold out`,
    target: (a) => est("MU", a, 12, "4-6 weeks"), confirm: "Guidance for next quarter tops $13 billion.", kill: "Contract prices fall in the January survey." },
  TLT: { name: "Long Treasury bonds", ticker: "TLT", cls: "ETF / Fund", horizon: "4-8 weeks", action: "Watch — waits on the December inflation print",
    thesis: "Inflation in services is cooling and few investors own long bonds. A soft reading would pull yields down quickly.",
    signals: (a) => `10-year yield at ${closeOn("^TNX", a).toFixed(2)}% on ${dl(a)} | Core inflation was 0.2% in November, from 0.3% in October | Prediction markets put a January rate cut at 38% on ${dl(a)}`,
    target: (a) => est("TLT", a, 5, "4-8 weeks"), confirm: "December core inflation comes in at 0.2% or lower.", kill: "The 10-year yield closes above 4.5%." },
  LMT: { name: "Lockheed Martin", ticker: "LMT", cls: "Equity / Stock", horizon: "2-3 months", action: "Avoid — fixed-price contracts are losing money",
    thesis: "Two older programs lose money at the price Lockheed agreed to. Another charge is likely with fourth-quarter results.",
    signals: (a) => `Shares ${moved("LMT", a, 21)} over the month to ${dl(a)} | The company booked $1.6 billion of charges in the second quarter | The Pentagon reopened a missile contract to rivals on Dec 7`,
    target: (a) => est("LMT", a, -8, "2-3 months"), confirm: "A new charge appears in January results.", kill: "The next fighter order lands above plan." },
  BTC: { name: "Bitcoin", ticker: "BTC-USD", cls: "Crypto", horizon: "4-8 weeks", action: "Watch — fund flows have to turn first",
    thesis: "Bitcoin has followed flows into US funds all year, and those have been negative for a month. The price is unlikely to recover before they do.",
    signals: (a) => `Bitcoin at $${money(closeOn("BTC-USD", a))} on ${dl(a)}, ${moved("BTC-USD", a, 7)} over seven days | US bitcoin funds lost $1.1 billion in the week to Dec 11 | Futures funding rates are near zero`,
    target: (a) => est("BTC-USD", a, 12, "4-8 weeks"), confirm: "Two straight weeks of money coming into the funds.", kill: "Bitcoin closes below $75,000." },
};
// The way one idea was written on an earlier day: same instrument, other words.
const as = (key, over) => ({ ...IDEAS[key], ...over });
const W_GDX = as("GDX", { action: "Watch — waits for gold to hold its high" });

const stored = (o, a) => ({
  name: o.name, ticker: o.ticker, cls: o.cls, horizon: o.horizon, thesis: o.thesis,
  signals: typeof o.signals === "function" ? o.signals(a) : o.signals, action: o.action,
  target: typeof o.target === "function" ? o.target(a) : o.target,
  checks: [o.confirm && `Confirm: ${o.confirm}`, o.kill && `Kill: ${o.kill}`].filter(Boolean).join(" · "),
});

const CAVEAT = "Ideas to research, not advice. Each one names what would prove it wrong.";
// Newest first. `intro` is the headline on its own line, then the read, which is
// how the current parser stores it.
const BRIEFS = [
  { intro: "Freight and metals are tightening while the wider market waits.\nTanker rates and copper stocks point the same way: supply is short and slow to respond. Bank insiders are buying. Trading is thin before the holiday.",
    items: [IDEAS.HG, IDEAS.FRO, IDEAS.GDX, IDEAS.NWFL, IDEAS.EQT], review: false },
  { intro: "Cold weather and short supply are doing most of the work.\nNatural gas joined tankers and uranium as a story about too little supply. The yen is the exception, and it turns on one central bank meeting.",
    items: [IDEAS.FRO, IDEAS.EQT, W_GDX, IDEAS.CCJ, IDEAS.JPY],
    kill: { note: "Re-checked overnight against the latest news.", items: [{ name: "Dollar/yen", ticker: "USD/JPY", why: "The Bank of Japan held rates at its December meeting, which is the condition this idea named." }] } },
  { intro: "Miners and shippers lead a market that is going sideways.\nThe index has barely moved in a week, but companies that own scarce supply keep rising. The yen is the largest crowded bet we can see.",
    items: [IDEAS.FRO, W_GDX, IDEAS.CCJ, IDEAS.JPY, IDEAS.FCX] },
  { intro: "The yen looks mispriced ahead of a busy week for central banks.\nThree central banks meet within five days, and markets expect nothing from Japan. Shipping and uranium ideas are unchanged.",
    items: [IDEAS.JPY, IDEAS.FRO, IDEAS.CCJ, as("GDX", { action: "Watch — waits for gold to hold its high", name: "VanEck Gold Miners ETF" }), IDEAS.FCX] },
  { intro: "Memory prices and power demand carry the AI trade now.\nThe chip designers have stalled while the companies supplying memory and electricity keep moving. Results this week test the first half of that.",
    items: [IDEAS.MU, IDEAS.FRO, IDEAS.CCJ, IDEAS.FCX, IDEAS.VST] },
  { intro: "Tanker rates jump as sanctions lengthen the trip.\nSupertanker day rates rose for a third week. Bonds are waiting for inflation data on Thursday.",
    items: [IDEAS.FRO, IDEAS.MU, IDEAS.CCJ, IDEAS.VST, IDEAS.TLT] },
  { intro: "Utilities are paying up for uranium.\nTwo long supply contracts in a week suggest buyers no longer expect prices to fall. Bitcoin still has no buyer of size.",
    items: [IDEAS.CCJ, IDEAS.MU, IDEAS.VST, IDEAS.TLT, IDEAS.BTC] },
  { intro: "Defence contracts are turning into a cost problem.\nFixed-price programs are hurting the large contractors even as budgets grow. Everything else waits on inflation data.",
    items: [IDEAS.LMT, IDEAS.VST, IDEAS.TLT, IDEAS.BTC] },
  // ------ stored before the parser learned to clean: every defect here is one
  // that was measured in production, so the reader-side cleaning is exercised.
  { intro: "Today's signals point to a commodity shock, a crowded AI complex, and insider buying in small banks as the headline movers.\n\nI'll run a few targeted searches to verify the strongest convergences before committing calls.\n===INTRO===\nToday's signals point to a commodity shock, a crowded AI complex, and insider buying in small banks: the clearest convergence is in copper-linked producers, where a 9.65% drop in the reference price has not yet reached equity estimates.",
    caveat: "", raw: true, items: [
      { name: "Copper producers (exposure to the 9.65% copper drop) — SELL side", ticker: "FCX", cls: "Equity / Stock", horizon: "weeks", action: "Avoid — copper drop not in estimates",
        thesis: "Freeport's earnings are the most geared of the large miners to the copper price, and consensus still embeds the prior level. A second-order hit to 2027 free cash flow follows if the reference price holds.",
        signals: "FRED copper reference price\n13,109, down 9.65% vs prior\n; miners lagging the S&P for a third\nweek (sector table); short interest rising at two peers", target: "−15% over 12 months (est.)", confirm: "two more weeks of inventory builds", kill: "LME stocks fall below 90,000 tonnes" },
      { name: "Vistra Corp. (nuclear / data-centre power toll-taker)", ticker: "VST", cls: "Equity / Stock", horizon: "months", action: "Watch — awaiting a signed contract",
        thesis: "A signed long-term nuclear contract would convert merchant exposure into annuity-like cash flow, which the market\npays a higher multiple for.",
        signals: "(1) Peer signed a 20-year contract on\nDec 3 (Reuters).\n(2) ERCOT demand forecast raised.\n(3) Prediction market on a federal permitting bill at 61%.", target: "+18% over 12 months (est.)", confirm: "contract announced", kill: "regulator blocks a peer's deal" },
      { name: "Community banks with insider clusters", ticker: "—", cls: "Equity / Stock", horizon: "months", action: "Watch — cluster buying across the group",
        thesis: "Several small lenders show open-market buying by directors in the same two weeks, which has tended to precede better results.",
        signals: "Form 4 clusters at three lenders; deposit costs\nfalling; regional bank index above its 50-day", target: "+10% over 12 months (est.)", confirm: "margins expand in January prints", kill: "credit costs jump" },
      // The token cap hit here: production stored the rest of the item blank.
      { name: "Bitcoin (BTC) / spot ETF flow reversal", ticker: "BTC", cls: "Crypto", horizon: "weeks", action: "", thesis: "Flows into US spot funds have been negative for four wee", signals: "", target: "", confirm: "", kill: "" },
    ] },
  { intro: "I now have enough verified data to write the brief. Rates and energy are pulling in opposite directions: long yields eased while crude slid for a second week, leaving refiners and bond proxies as the two places where signals agree.",
    caveat: "", raw: true, items: [
      { name: "USD/JPY — yen carry unwind (crowded short, BoJ asymmetry)", ticker: "USD/JPY", cls: "FX / Currency pair", horizon: "weeks", action: "Sell — crowded yen short into the BoJ",
        thesis: "Speculative yen shorts are near a record while wage data supports a rate rise; the skew favours a sharp reversal rather than a drift.",
        signals: "FRED USD/JPY 156.2 (+0.4% vs prior); CFTC positioning at an extreme; \nPolymarket hike odds 41%", target: "−6% over 12 months (est.)", confirm: "BoJ guidance shifts", kill: "BoJ holds and guides lower" },
      { name: "iShares 20+ Year Treasury Bond ETF (duration)", ticker: "TLT", cls: "ETF / Fund", horizon: "weeks", action: "Watch — needs a soft inflation print",
        thesis: "Long yields have eased for two weeks and positioning is light, so a soft print would travel.", signals: "10Y–2Y curve flattening (FRED); real-money buyers returning per Bloomberg; prediction market cut odds 38%", target: "+8% over 12 months (est.)", confirm: "core inflation 0.2% or lower", kill: "10-year yield back above 4.5%" },
      { name: "Negative control: Exxon Mobil", ticker: "XOM", cls: "Equity / Stock", horizon: "months", action: "Watch — no signal here", thesis: "Included as a negative control. No convergence found; nothing here to act on.", signals: "none", target: "flat", confirm: "n/a", kill: "n/a" },
      { name: "Lockheed Martin Corporation", ticker: "LMT", cls: "Equity / Stock", horizon: "months", action: "Avoid — charge risk on fixed-price work", thesis: "Two programs are running over budget at a fixed price, and another charge is likely with the fourth quarter.", signals: "Q2 charges of $1.6B; Pentagon reopened a missile award; peer guided margins lower", target: "−10% over 12 months (est.)", confirm: "a new charge in January", kill: "fighter order above plan" },
    ] },
];

/** Weekdays the exchange was open, newest first, starting today (or the last one before it). */
const briefDays = (() => { let d = ymd(now); while (isWeekend(d) || HOLIDAYS.has(d)) d = prevWeekday(d); const out = [d]; while (out.length < 40) { d = prevWeekday(d); if (!HOLIDAYS.has(d)) out.push(d); } return out; })();
const briefDay = (i) => briefDays[i];
const sessionBefore = (d) => { const i = SERIES.SPY.findIndex((b) => b.date < d); return SERIES.SPY[i].date; };
const briefRow = (b, d, i) => ({
  id: id(), user_id: USER_ID, brief_date: d, intro: b.intro, caveat: b.caveat ?? CAVEAT,
  items: b.items.map((o) => stored(o, sessionBefore(d))),
  reviewed_at: i > 3 ? new Date(dayMs(d) + 7 * day).toISOString() : null,
  roi: null, kill_alert: b.kill ? { at: new Date(dayMs(d) + 22 * hr).toISOString(), ...b.kill } : null,
  created_at: i === 0 ? iso(Math.min(5 * hr, Math.max(now - dayMs(d), 60_000))) : new Date(dayMs(d) + 10.5 * hr).toISOString(),
});

// One more, about a month old: far enough back to have a result.
const monthOld = briefDays.find((d) => (now - dayMs(d)) / day >= 29) ?? briefDays[20];
const OLD_BRIEF = { intro: "Power and freight are where supply is short.\nElectricity demand is growing faster than plants can be built, and ships are taking longer routes. Bonds are the hedge if growth slows.",
  items: [IDEAS.VST, as("FRO", { action: "Buy — rates are rising from a low base" }), as("TLT", { action: "Buy — few investors own long bonds" }), IDEAS.LMT, as("FCX", { action: "Accumulate — copper supply is slipping" })] };

// ---------- the graded record ----------
// About 60 calls over five months. Outcomes are computed from SERIES the way
// lib/calls grades them; the seed picks which calls were made, tilted so that
// roughly 45% go the right way, which is about what the real record shows.
const CALL_NAMES = ["FRO", "CCJ", "GDX", "FCX", "EQT", "MU", "VST", "NVDA", "AMD", "XOM", "LMT", "BA", "INTC", "CF", "TLT", "META", "TSLA", "GLD", "KRE", "SMH", "USD/JPY", "HG=F", "CL=F", "BTC-USD", "NWFL", "TSM"];
const PRICED = { "USD/JPY": "JPY=X" };
function callRow({ instrument, action, d, horizonDays, targetPct = 10, conviction = 3, crowded = "quiet", source = "brief" }) {
  const sym = PRICED[instrument] ?? instrument;
  const horizon = ymd(dayMs(d) + horizonDays * day), today = ymd(now), last = SERIES.SPY[0].date;
  const final = horizon <= today, old = now - dayMs(d) >= 30 * day;
  const end = final ? horizon : last;
  const pct = (s) => Number(((closeOn(s, end) / closeOn(s, d) - 1) * 100).toFixed(2));
  const graded = final || old, actual = graded ? pct(sym) : null;
  const dir = /^(buy|accumulate)/i.test(action) ? 1 : /^(sell|avoid)/i.test(action) ? -1 : 0;
  return {
    id: id(), user_id: USER_ID, source, instrument, graded_symbol: sym, action, conviction, target_text: `est. ${targetPct >= 0 ? "+" : "−"}${Math.abs(targetPct)}%`,
    target_base: targetPct, target_kind: "pct", horizon_date: horizon, crowded, created_at: new Date(dayMs(d) + 10.5 * hr).toISOString(), call_date: d,
    actual_pct: actual, bench_pct: graded ? pct("SPY") : null, direction_hit: graded && dir ? (dir === 1 ? actual > 0 : actual < 0) : null,
    target_err_pct: final ? Number((actual - targetPct).toFixed(2)) : null, graded_at: final ? new Date(dayMs(horizon) + 30 * hr).toISOString() : null,
  };
}
const CALLS = (() => {
  const r = rng("calls"), rows = [], days = SERIES.SPY.map((b) => b.date);
  const recent = new Map();
  for (let i = 100; i > 14 && rows.length < 44; i -= 1 + Math.floor(r() * 3)) {
    const d = days[i], want = r() < 0.5;
    const start = Math.floor(r() * CALL_NAMES.length), horizonDays = r() < 0.6 ? 45 : 90;
    for (let k = 0; k < CALL_NAMES.length; k++) {
      const instrument = CALL_NAMES[(start + k) % CALL_NAMES.length];
      if (recent.get(instrument) > i - 25 && recent.has(instrument) && recent.get(instrument) - i < 25) continue;
      const long = r() < 0.78, action = long ? (r() < 0.5 ? "buy" : "accumulate") : (r() < 0.5 ? "avoid" : "sell");
      const row = callRow({ instrument, action, d, horizonDays, targetPct: (long ? 1 : -1) * (6 + Math.floor(r() * 10)), conviction: 2 + Math.floor(r() * 3), crowded: ["quiet", "quiet", "warm", "hot"][Math.floor(r() * 4)], source: r() < 0.8 ? "brief" : "analyze" });
      if (row.direction_hit !== want) continue;
      rows.push(row); recent.set(instrument, i); break;
    }
  }
  // The same idea filed again on the days after it, as the old recorder did.
  for (const seed of rows.filter((x) => x.source === "brief" && x.direction_hit != null).slice(4, 7)) {
    const at = days.indexOf(seed.call_date);
    for (const back of [1, 2]) rows.push(callRow({ instrument: seed.instrument, action: seed.action, d: days[at - back], horizonDays: 45, targetPct: seed.target_base, conviction: seed.conviction, crowded: seed.crowded }));
  }
  // Watch calls name no direction; baskets name no single instrument.
  for (const [n, instrument] of [[62, "FCX"], [40, "TLT"], [33, "BTC-USD"]]) rows.push(callRow({ instrument, action: "watch", d: days[n], horizonDays: 45 }));
  for (const [n, instrument, action] of [[71, "CIFR / HUT", "buy"], [55, "PAAI, DCX, MKDW", "avoid"], [38, "Copper producers", "sell"]]) {
    rows.push({ ...callRow({ instrument: "SPY", action, d: days[n], horizonDays: 45 }), instrument, graded_symbol: "void", actual_pct: null, bench_pct: null, direction_hit: null, target_err_pct: null, graded_at: null });
  }
  // Still open: what the last ten briefs flagged, once each.
  for (const [key, back, horizonDays] of [["FRO", 5, 90], ["CCJ", 6, 180], ["MU", 6, 90], ["EQT", 1, 90], ["JPY", 3, 90], ["GDX", 0, 180], ["HG", 0, 180], ["NWFL", 0, 180], ["LMT", 7, 180]]) {
    const o = IDEAS[key];
    rows.push(callRow({ instrument: o.ticker, action: o.action.split(" ")[0].toLowerCase(), d: briefDay(back), horizonDays, targetPct: 10 }));
  }
  return rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
})();

// ---------- one saved analysis, so the report opens offline ----------
const A = SERIES.SPY[0].date;
const nv = closeOn("NVDA", A);
const ANALYSIS = `===SUMMARY===
Nvidia still sells every AI chip it can make, and its customers have raised their 2026 budgets again. The open question is no longer demand but how much of the next two years the price already assumes.
===FUNDAMENTAL===
[Constructive] Data-centre revenue grew 66% from a year earlier in the third quarter, with gross margin at 73%. Cash generation covers buybacks and supply commitments. Two customers are more than a third of sales.
Verify: the customer concentration note in the latest 10-Q.
===VALUATION===
[Mixed] At $${money(nv)} on ${dl(A)} the shares trade near 26 times next year's expected earnings. That is reasonable for this growth rate, but it leaves no room for a year of flat spending.
Verify: consensus earnings for fiscal 2028, and how much they rose in the last quarter.
===TECHNICAL===
[Mixed] The shares are ${moved("NVDA", A, 21)} over the month to ${dl(A)} and ${moved("NVDA", A, 126)} over six months. The range has been wide with no clear direction.
Verify: whether the price holds its 200-day average.
===HEALTH===
[Constructive] The price sits close to its longer averages while earnings keep growing, which is an orderly trend and not an overheated one.
Verify: the 50-day average against the 200-day.
===FACTOR===
[Mixed] Strong on quality and size, weaker on value. Momentum has faded since the summer.
Verify: the factor weights in a large momentum ETF at its next rebalance.
===MACRO===
[Cautious] Export rules on advanced chips can change with little notice, and China is still a meaningful share of possible sales.
Verify: the latest Commerce Department notice on chip exports.
===SIGNALS===
[Mixed] Insiders have only sold, mostly under pre-set plans. Large funds trimmed slightly in the last quarterly filings.
Verify: Form 4 filings from the last 30 days.
===RISK===
[Cautious] A pause in spending by two or three cloud companies would hit orders within two quarters. A position over 5% of a portfolio takes on most of that risk alone.
Verify: 2026 capital spending guidance from the four largest cloud companies.
===VERDICT===
Buy · conviction 3/5
12-mo estimates: bear $${money(nv * 0.72)}, base $${money(nv * 1.16)}, bull $${money(nv * 1.42)} — spending pauses, spending grows as guided, or margins hold as volumes double (est.)
Entry thinking: build in parts, adding below $${money(nv * 0.94)}.
Wrong if: a large cloud customer cuts its 2026 spending guidance, or the shares close below $${money(nv * 0.78)}.
===BOTTOMLINE===
Demand is not in doubt; the price is. Nvidia is worth owning in a size you could hold through a 30% fall.`;

const watch = (symbol, asset_class, lean, lean_reason, update_text, watch_text, thesis, conviction, days, more = {}) => ({
  id: id(), user_id: USER_ID, symbol, asset_class, lean, lean_reason, update_text, watch_text, thesis, conviction, note: "", status: "ok", last_scan_at: iso(5 * hr), created_at: iso(days * day), ...more,
});
const news = (headline, source, why, symbol, asset_class, signal, hours) => ({ id: id(), user_id: USER_ID, headline, source, why, symbol, asset_class, signal, recency: `${hours}h`, created_at: iso(hours * hr) });

const T = EMPTY ? {} : {
  scout_picks: [
    { id: id(), user_id: USER_ID, kind: "brief-intro", name: "__brief__", symbol: "—", asset_class: "—", why: BRIEFS[0].intro, now_catalyst: "", check_text: CAVEAT, action: null, target: null, change_pct: null, data_source: null, created_at: iso(5 * hr) },
    ...BRIEFS[0].items.map((o) => stored(o, sessionBefore(briefDay(0)))).map((o) => ({
      id: id(), user_id: USER_ID, kind: "opportunity", name: o.name, symbol: o.ticker, asset_class: o.cls, why: o.thesis, now_catalyst: o.signals,
      check_text: o.checks, action: o.action, target: o.target, change_pct: null, data_source: o.horizon, created_at: iso(5 * hr),
    })),
  ],
  watchlist: [
    watch("NVDA", "Equity / Stock", "constructive", "Customers raised their 2026 budgets again.", "Two cloud companies lifted spending plans this week; nothing changes the thesis.", "Gross margin in the February results.", "The default supplier for AI computing, sold out for a year.", 4, 40),
    watch("MSFT", "Equity / Stock", "mixed", "Cloud growth is steady but spending is rising faster.", "Azure growth held at 39%. Investors are asking when the spending pays back.", "How much of cloud growth comes from AI.", "", 3, 38),
    watch("CCJ", "Equity / Stock", "constructive", "Utilities are signing longer contracts.", "The long-term uranium price rose again at the end of November.", "New supply from Kazakhstan.", "Uranium buyers have to sign contracts, and supply is years away.", 4, 12),
    watch("FRO", "Equity / Stock", "constructive", "Tanker day rates are still rising.", "Supertanker rates rose for a third week as routes lengthen.", "Whether rates hold through mid-January.", "", 3, 7),
    watch("GDX", "ETF / Fund", "constructive", "Miners' margins are widening.", "Two large miners reported lower costs than guided.", "Gold holding above $4,000.", "Own the miners, not the metal: costs rise slower than the price.", 3, 21),
    watch("HG=F", "Commodity", "constructive", "Mine supply keeps slipping.", "Codelco cut its 2027 output guidance.", "Chinese factory data in January.", "", 3, 5),
    watch("BTC-USD", "Crypto", "cautious", "Money is still leaving the US funds.", "US bitcoin funds lost $1.1 billion last week.", "Two straight weeks of inflows.", "", 2, 9),
    watch("EUR/USD", "FX / Currency pair", "mixed", "The rate gap is closing slowly.", "Two ECB officials said rates are at the right level.", "Eurozone inflation, first estimate.", "", 3, 2),
  ],
  news_items: [
    news("Codelco cuts 2027 copper output guidance after mine delays", "Reuters", "The second large producer to do so this month. Less supply supports the price.", "HG=F", "Commodity", "constructive", 2),
    news("Supertanker rates climb for a third week on longer voyages", "Lloyd's List", "Frontline earns daily rates on most of its fleet, so this reaches profit quickly.", "FRO", "Equity / Stock", "constructive", 3),
    news("Bank of Japan holds rates and gives no date for the next move", "Nikkei", "Removes the reason for our yen idea. It was dropped from today's brief.", "USD/JPY", "FX / Currency pair", "cautious", 5),
    news("US gas exports hit a record as a cold front builds", "Bloomberg", "More demand for a producer with little of its output pre-sold.", "EQT", "Equity / Stock", "constructive", 6),
    news("Cloud companies lift 2026 spending plans again", "CNBC", "Supports chip demand; the worry is what it does to their own margins.", "NVDA", "Equity / Stock", "constructive", 8),
    news("Bitcoin funds see a fourth week of withdrawals", "CoinDesk", "Price has followed these flows all year.", "BTC-USD", "Crypto", "cautious", 9),
    news("Utility signs ten-year uranium supply contract", "Financial Times", "Longer contracts at higher prices are the core of the Cameco thesis.", "CCJ", "Equity / Stock", "constructive", 11),
    news("Treasury yields little changed before the holiday", "Reuters", "No new information for bonds until December inflation data.", "TLT", "ETF / Fund", "neutral", 12),
  ],
  themes: ["AI infrastructure", "Uranium & nuclear", "Gold & miners", "Shipping"].map((label, i) => ({ id: id(), user_id: USER_ID, label, created_at: iso((30 - i) * day) })),
  settings: [
    { user_id: USER_ID, scout_interval_minutes: 1440, last_sweep_at: iso(5 * hr), news_source: "All", news_focus: "", brief_email_enabled: true, watch_enabled: true, voices: "", push_enabled: true, timezone: "Asia/Singapore", onboarded_at: iso(30 * day), updated_at: iso(day) },
  ],
  calls: CALLS,
  daily_briefs: [...BRIEFS.map((b, i) => briefRow(b, briefDay(i), i)), briefRow(OLD_BRIEF, monthOld, 20)],
  analyses: [
    { id: id(), user_id: USER_ID, symbol: "NVDA", query: "NVDA", asset_class: "Equity / Stock", content: ANALYSIS, extras: { meta: { verified: true, resolved: null, gaps: [] } }, personal: false, shared_from: null, created_at: iso(20 * hr) },
  ],
  chat_messages: [],
  properties: [],
  property_outlooks: [],
  subscriptions: [],
  feature_usage: [],
  device_tokens: [],
};

// Shared across accounts, so an empty account still has prices.
T.ticker_series = Object.entries(SERIES).map(([ticker, bars]) => ({ ticker, bars, fetched_at: iso() }));

function planState() {
  if (PLAN === "trial") return { subscription: null, created_at: user.created_at, usage: { analysis: 1, chat: 4 } };
  if (PLAN === "free") return { subscription: null, created_at: iso(60 * day), usage: { analysis: 2, chat: 9 } };
  return {
    subscription: { plan: PLAN, status: "active", provider: "stripe", current_period_end: iso(-20 * day), cancel_at_period_end: false, billing_interval: "year" },
    created_at: iso(60 * day), usage: { analysis: 7, deep: 3, chat: 22, sweep: 2, update: 5 },
  };
}

const RPC = {
  my_plan_state: () => planState(),
  consume_feature: () => 9,
  bump_ai_usage: () => true,
  replace_scout_picks: () => null,
  replace_news: () => null,
};

// ---------------------------------------------------------------- server
function send(res, status, body, headers = {}) {
  const data = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*", ...headers });
  res.end(data);
}

// PostgREST's filter operators, as far as the app uses them. A column a row
// doesn't have passes every filter, so fixtures can stay partial.
const cmp = (a, b) => (typeof a === "number" && !Number.isNaN(Number(b)) ? a - Number(b) : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
const listOf = (v) => (v.match(/"(?:[^"\\]|\\.)*"|[^,]+/g) ?? []).map((x) => x.replace(/^"|"$/g, ""));
function test(row, col, expr) {
  if (expr.startsWith("not.")) return !(col in row) || !test(row, col, expr.slice(4));
  const at = expr.indexOf("."), op = expr.slice(0, at), v = expr.slice(at + 1);
  if (!(col in row)) return true;
  const x = row[col];
  if (op === "is") return v === "null" ? x == null : String(x) === v;
  if (x == null) return false;
  if (op === "eq") return String(x) === v;
  if (op === "neq") return String(x) !== v;
  if (op === "in") return listOf(v.slice(1, -1)).includes(String(x));
  if (op === "ilike") return new RegExp(`^${v.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[*%]/g, ".*")}$`, "i").test(String(x));
  if (op === "gt") return cmp(x, v) > 0;
  if (op === "gte") return cmp(x, v) >= 0;
  if (op === "lt") return cmp(x, v) < 0;
  if (op === "lte") return cmp(x, v) <= 0;
  return true;
}
const splitTop = (v) => { const out = []; let depth = 0, cur = ""; for (const c of v) { if (c === "(") depth++; if (c === ")") depth--; if (c === "," && !depth) { out.push(cur); cur = ""; } else cur += c; } if (cur) out.push(cur); return out; };
const testOr = (row, v) => splitTop(v.slice(1, -1)).some((c) => { const at = c.indexOf("."); return test(row, c.slice(0, at), c.slice(at + 1).replace(/"/g, "")); });   // values may be quoted

function filterRows(rows, params) {
  let out = rows;
  for (const [k, v] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    out = out.filter((r) => (k === "or" ? testOr(r, v) : test(r, k, v)));
  }
  const order = params.get("order");
  if (order) {
    const keys = order.split(",").map((o) => { const [col, ...m] = o.split("."); const desc = m.includes("desc"); return { col, sign: desc ? -1 : 1, nullsFirst: m.includes("nullsfirst") || (desc && !m.includes("nullslast")) }; });
    out = [...out].sort((a, b) => {
      for (const { col, sign, nullsFirst } of keys) {
        const x = a[col], y = b[col];
        if (x == null && y == null) continue;
        if (x == null || y == null) return (x == null) === nullsFirst ? -1 : 1;
        const c = cmp(x, y) * sign;
        if (c) return c;
      }
      return 0;
    });
  }
  const limit = params.get("limit");
  return limit ? out.slice(0, Number(limit)) : out;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  let body = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { /* ignore */ }
  if (req.method === "OPTIONS") return send(res, 204);

  // ---- auth
  if (url.pathname === "/auth/v1/user") return send(res, 200, user);
  if (url.pathname === "/auth/v1/token") return send(res, 200, session);
  if (url.pathname === "/auth/v1/logout") return send(res, 204);
  if (url.pathname.startsWith("/auth/v1/")) return send(res, 200, {});

  // ---- rpc
  const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)/);
  if (rpc) {
    const fn = RPC[rpc[1]];
    return send(res, 200, fn ? fn(body) : null);
  }

  // ---- tables
  const tm = url.pathname.match(/^\/rest\/v1\/([a-z_]+)/);
  if (tm) {
    const table = tm[1];
    const rows = (T[table] ??= []);
    const single = /vnd\.pgrst\.object/.test(req.headers.accept || "");
    if (req.method === "GET" || req.method === "HEAD") {
      const out = filterRows(rows, url.searchParams);
      if (single) return out.length ? send(res, 200, out[0]) : send(res, 406, { code: "PGRST116", message: "no rows", details: "", hint: null });
      return send(res, 200, out, { "Content-Range": `0-${Math.max(out.length - 1, 0)}/${out.length}` });
    }
    if (req.method === "POST") {
      const list = (Array.isArray(body) ? body : [body]).filter(Boolean).map((r) => ({ id: id(), created_at: iso(), ...r }));
      // Mirror production's unique indexes so duplicate handling can be exercised.
      const UNIQUE = { watchlist: (r) => `${r.user_id}|${r.symbol}`, themes: (r) => `${r.user_id}|${String(r.label).toLowerCase()}` };
      const key = UNIQUE[table];
      const upsert = /resolution=merge-duplicates/.test(req.headers.prefer || "");
      if (upsert) {
        // Merge onto the conflict target (or the table's primary key), as Postgres does.
        const cols = (url.searchParams.get("on_conflict") || { ticker_series: "ticker", market_snapshots: "snap_date", settings: "user_id" }[table] || "id").split(",");
        const same = (a, b) => cols.every((c) => String(a[c]) === String(b[c]));
        const src = (Array.isArray(body) ? body : [body]).filter(Boolean);
        const merged = src.map((r, i) => { const hit = rows.find((x) => same(x, r)); if (hit) return Object.assign(hit, r); rows.push(list[i]); return list[i]; });
        return send(res, 201, single ? merged[0] : merged);
      }
      if (key && !upsert && list.some((r) => rows.some((x) => key(x) === key(r)))) {
        return send(res, 409, { code: "23505", message: "duplicate key value violates unique constraint", details: "", hint: null });
      }
      rows.push(...list);
      return send(res, 201, single ? list[0] : list);
    }
    if (req.method === "PATCH") {
      const hit = filterRows(rows, url.searchParams);
      hit.forEach((r) => Object.assign(r, body));
      return send(res, 200, single ? hit[0] ?? null : hit);
    }
    if (req.method === "DELETE") {
      const hit = new Set(filterRows(rows, url.searchParams));
      T[table] = rows.filter((r) => !hit.has(r));
      return send(res, 200, single ? null : [...hit]);
    }
  }
  send(res, 404, { message: "mock: not found", path: url.pathname });
});

server.listen(PORT, () => {
  const cookie = "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url");
  console.log(`mock supabase on http://localhost:${PORT} (plan=${PLAN}${EMPTY ? ", empty" : ""})`);
  console.log(`cookie: sb-localhost-auth-token=${cookie}`);
});

export { session };
