// The emailed link: opening it must change nothing, and pressing the button on
// the page it leads to must work in any browser, for every kind of link.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const verifyOtp = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { verifyOtp } }) }));

import { GET, POST } from "./route";

const URL_BASE = "https://bacon.test/api/auth/confirm";
const get = (query: string) => GET(new NextRequest(`${URL_BASE}?${query}`));
const post = (fields: Record<string, string>, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) =>
  POST(new NextRequest(URL_BASE, { method: "POST", body: new URLSearchParams(fields), headers: { host: "bacon.test", ...headers } }));
const to = (res: Response) => new URL(res.headers.get("location")!);

beforeEach(() => { verifyOtp.mockReset(); verifyOtp.mockResolvedValue({ error: null }); });

describe("GET /api/auth/confirm", () => {
  it("asks first: the link is not used up by opening it", async () => {
    const url = to(await get("token_hash=abc&type=email&next=/watchlist"));
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(url.pathname).toBe("/login/confirm");
    expect(Object.fromEntries(url.searchParams)).toEqual({ token_hash: "abc", type: "email", next: "/watchlist" });
  });

  it("sends each kind of link to its own landing page", async () => {
    const next = async (type: string) => to(await get(`token_hash=abc&type=${type}`)).searchParams.get("next");
    expect(await next("signup")).toBe("/onboarding");
    expect(await next("recovery")).toBe("/login/reset");
    expect(await next("email")).toBe("/");
    expect(await next("email_change")).toBe("/");
  });

  it("finds the destination inside the callback address an email template passes on", async () => {
    const next = async (redirectTo: string) =>
      to(await get(`token_hash=abc&type=email&next=${encodeURIComponent(redirectTo)}`)).searchParams.get("next");
    expect(await next("https://bacon.test/api/auth/callback?next=%2Fonboarding")).toBe("/onboarding");
    expect(await next("https://bacon.test/api/auth/callback")).toBe("/");
    expect(await next("https://elsewhere.test/watchlist")).toBe("/");
    expect(await next("https://bacon.test/api/auth/callback?next=https://elsewhere.test")).toBe("/");
  });

  it("sends a link with a missing or unknown part back to sign in", async () => {
    for (const q of ["type=email", "token_hash=abc&type=nonsense"]) {
      const url = to(await get(q));
      expect(url.pathname).toBe("/login");
      expect(url.searchParams.get("error")).toBe("auth");
    }
  });
});

describe("POST /api/auth/confirm", () => {
  it.each(["email", "magiclink", "signup", "invite", "email_change", "recovery"])("signs in with a %s link and moves on", async (type) => {
    const res = await post({ token_hash: "abc", type, next: "/watchlist" });
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "abc", type });
    // 303, so the browser follows with a GET instead of posting the form again.
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://bacon.test/watchlist");
  });

  it("says so when the link has expired", async () => {
    verifyOtp.mockResolvedValue({ error: { message: "Email link is invalid or has expired" } });
    const res = await post({ token_hash: "abc", type: "email", next: "/watchlist" });
    const url = to(res);
    expect(res.status).toBe(303);
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("reason")).toMatch(/expired/);
    expect(url.searchParams.get("next")).toBe("/watchlist");
  });

  it("only takes the answer from our own page; anything else is asked again", async () => {
    const other: Record<string, string>[] = [
      { "sec-fetch-site": "cross-site", origin: "https://elsewhere.test" },
      { "sec-fetch-site": "same-site" },
      { origin: "https://elsewhere.test" },
      { origin: "null" },
      {},
    ];
    for (const headers of other) {
      const res = await post({ token_hash: "abc", type: "email" }, headers);
      expect(to(res).pathname).toBe("/login/confirm");
    }
    expect(verifyOtp).not.toHaveBeenCalled();
    // A browser too old to send Sec-Fetch-Site still names where the form was.
    expect((await post({ token_hash: "abc", type: "email" }, { origin: "https://bacon.test" })).headers.get("location")).toBe("https://bacon.test/");
  });
});
