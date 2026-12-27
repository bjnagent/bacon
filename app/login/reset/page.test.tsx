import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

let claims: Record<string, unknown> | null;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: claims && { claims } }) } }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("./ResetForm", () => ({ default: ({ email }: { email: string }) => <form data-email={email} /> }));

import ResetPasswordPage from "./page";

const html = async () => renderToStaticMarkup(await ResetPasswordPage({ searchParams: Promise.resolve({}) }));
const openedAgo = (s: number) => [{ method: "recovery", timestamp: Math.floor(Date.now() / 1000) - s }];

beforeEach(() => { claims = null; });

describe("/login/reset", () => {
  it("takes a new password from someone who just opened the link", async () => {
    claims = { sub: "u1", email: "me@bacon.test", amr: openedAgo(60) };
    expect(await html()).toContain('data-email="me@bacon.test"');
  });

  it("says the link has expired to someone who was signed in anyway, and where to get another", async () => {
    claims = { sub: "u1", email: "me@bacon.test", amr: openedAgo(7200) };
    const out = await html();
    expect(out).toContain("That link has expired");
    expect(out).toContain('href="/account/password"');
    expect(out).not.toContain("<form");
  });

  it("sends a signed-out visitor to ask for a fresh link", async () => {
    await expect(html()).rejects.toThrow("redirect /login?error=reset");
  });
});
