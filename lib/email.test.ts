import { describe, it, expect, vi, afterEach } from "vitest";
import { briefEmail, esc, killEmail } from "./email";
import type { DailyBrief, Idea, PriceSeries } from "./marketTypes";

const idea = (o: Partial<Idea> = {}): Idea => ({
  id: "1", name: "Cameco", symbol: "CCJ", ticker: "CCJ", cls: "Equity / Stock", horizon: "3–6 months", verb: "Buy", hook: "h", thesis: "Contract cycle turning.",
  signals: ["Term price up"], target: "", confirm: "volumes rise", kill: "Restart pulled forward.", status: "new", firstFlagged: "2026-12-22", run: 1, ...o,
});
const brief = (o: Partial<DailyBrief> = {}): DailyBrief => ({
  id: "b", briefDate: "2026-12-22", generatedAt: null, headline: "Shipping got tighter", read: "Rates rose.", caveat: null, items: [idea()], changes: null, ...o,
});
const prices = { CCJ: {
  symbol: "CCJ", priced: "CCJ", label: "Cameco", kind: "equity", unit: "$", decimals: 2, last: 90, change: 1, changePct: 1.1, asOf: "2026-12-21", live: false, source: "t", usual: null,
  points: [{ d: "2026-12-17", c: 100 }, { d: "2026-12-21", c: 90 }],
} satisfies PriceSeries };

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

describe("esc", () => {
  it("escapes markup and quotes", () => {
    expect(esc(`<a href="x" onclick='y'>&</a>`)).toBe("&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;");
    expect(esc(null)).toBe("");
  });
});

describe("briefEmail", () => {
  it("can't be made to carry markup by model-written text", () => {
    const { html } = briefEmail(brief({
      headline: "<h1>x", read: `<img src=x onerror=alert(1)>`,
      items: [idea({ name: `<a href="https://phish.test">Sign in</a>`, thesis: "<script>x()</script>", kill: `"><b>`, verb: "<i>", ticker: "<u>" })],
      changes: { since: "2026-12-21", newCount: 1, standingCount: 0, dropped: [{ name: "<s>", ticker: "", symbol: null, verb: "", firstFlagged: "" }], killed: [{ ticker: "<em>", symbol: null, why: "" }] },
    }), "Tue 22 Dec");
    for (const bad of ["<script>", `<a href="https://phish.test">`, "<img", "<h1>x", "<i>", "<u>", "<s>", "<em>", `"><b>`]) expect(html).not.toContain(bad);
    expect(html).toContain("&lt;script&gt;x()&lt;/script&gt;");
  });

  it("makes the day's read the subject, on one line", () => {
    expect(briefEmail(brief(), "d").subject).toBe("Shipping got tighter");
    expect(briefEmail(brief({ headline: "a\r\nBcc: x@y.test" }), "d").subject).toBe("a Bcc: x@y.test");
    expect(briefEmail(brief({ headline: null }), "d").subject).toBe("Today’s brief: Cameco");
    expect(briefEmail(brief({ headline: "x".repeat(300) }), "d").subject.length).toBeLessThanOrEqual(110);
  });

  it("prices a standing idea from the day it was flagged, and says so", () => {
    const m = briefEmail(brief({ items: [idea({ status: "standing", firstFlagged: "2026-12-17", run: 4 })] }), "d", prices);
    expect(m.text).toContain("Cameco (CCJ), $90.00, −10.0% since flagged");
    expect(m.html).toContain("since flagged");
  });

  it("shows a new idea's last session, and nothing when there is no price", () => {
    expect(briefEmail(brief(), "d", prices).text).toContain("$90.00, +1.1%");
    expect(briefEmail(brief(), "d", prices).text).not.toContain("since flagged");
    expect(briefEmail(brief(), "d").text).toContain("Cameco (CCJ)\n");
  });

  it("links back to the app only when the site URL is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    expect(briefEmail(brief(), "d").html).not.toContain("href=");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://bacon.test/");
    const { html, text } = briefEmail(brief(), "d");
    expect(html).toContain(`href="https://bacon.test/"`);
    expect(html).toContain(`href="https://bacon.test/account"`);
    expect(text).toContain("https://bacon.test/account");
  });
});

describe("killEmail", () => {
  it("names the idea and hedges, because the check reads the open web", () => {
    const m = killEmail([{ ticker: "CCJ", why: "<b>Restart</b> moved up." }], "d");
    expect(m.subject).toBe("CCJ looks wrong now");
    expect(m.html).not.toContain("<b>Restart");
    expect(killEmail([{ ticker: "—", name: "Copper", why: "a" }, { ticker: "FRO", why: "b" }], "d").subject).toBe("2 ideas look wrong now");
  });
});

describe("sending", () => {
  it("is bounded in time and never throws", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("BRIEF_EMAIL_FROM", "Bacon <brief@example.com>");
    vi.resetModules();
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(JSON.parse(String(init.body)).text).toBeTruthy();
      throw Object.assign(new Error("aborted"), { name: "TimeoutError" });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { sendBriefEmail, sendKillAlertEmail } = await import("./email");
    expect(await sendBriefEmail("a@x.test", brief(), "d")).toBe(false);
    expect(await sendKillAlertEmail("a@x.test", [{ ticker: "CCJ", why: "x" }], "d")).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
