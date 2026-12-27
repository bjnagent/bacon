import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { signOut: h.signOut } }) }));

import { POST } from "./route";

const post = () => POST(new NextRequest("https://bacon.test/api/auth/signout", { method: "POST", headers: { cookie: "sb-x-auth-token=a; other=b" } }));

beforeEach(() => { h.signOut.mockReset(); });

describe("POST /api/auth/signout", () => {
  it("ends the session on this device only, and lands on the sign-in page", async () => {
    h.signOut.mockResolvedValue({ error: null });
    const res = await post();
    expect(h.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://bacon.test/login?signedout=1");
  });

  it("still clears this device's session cookies when the auth server can't be reached", async () => {
    h.signOut.mockRejectedValue(new Error("offline"));
    const res = await post();
    expect(res.cookies.get("sb-x-auth-token")?.value).toBe("");
    expect(res.cookies.get("other")).toBeUndefined();
  });
});
