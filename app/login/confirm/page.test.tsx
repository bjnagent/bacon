import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

let claims: { sub: string; email?: string } | null;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: claims && { claims } }) } }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));

import ConfirmPage from "./page";

const html = async (sp: Record<string, string>) => renderToStaticMarkup(await ConfirmPage({ searchParams: Promise.resolve(sp) }));

beforeEach(() => { claims = null; });

describe("/login/confirm", () => {
  it("is a plain form that posts the link, so it needs no script", async () => {
    const out = await html({ token_hash: "abc", type: "email", next: "/watchlist" });
    expect(out).toMatch(/<form[^>]* action="\/api\/auth\/confirm" method="post"/);
    expect(out).toContain('name="token_hash" value="abc"');
    expect(out).toContain('name="type" value="email"');
    expect(out).toContain('name="next" value="/watchlist"');
    expect(out).toContain("Sign in to Bacon?");
    expect(out).not.toContain("already signed in");
  });

  it("names the account that is signed in now, and offers to stay in it", async () => {
    claims = { sub: "u1", email: "me@bacon.test" };
    const out = await html({ token_hash: "abc", type: "email", next: "/" });
    expect(out).toContain("already signed in as <strong>me@bacon.test</strong>");
    expect(out).toContain("Stay in this account");
  });

  it("words each kind of link for what it does", async () => {
    expect(await html({ token_hash: "abc", type: "signup" })).toContain("Confirm your email");
    expect(await html({ token_hash: "abc", type: "recovery" })).toContain("Reset your password?");
    expect(await html({ token_hash: "abc", type: "email_change" })).toContain("Change your email?");
  });

  it("goes to sign in when there is no link to use", async () => {
    await expect(html({})).rejects.toThrow("redirect /login");
  });
});
