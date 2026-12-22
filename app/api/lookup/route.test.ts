import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ ok: true }));
const register = vi.hoisted(() => ({ list: [] as { symbol: string; name: string }[] }));
vi.mock("@/lib/api", () => ({
  requireUser: async () => (auth.ok ? { user: { id: "u1" } } : new Response("{}", { status: 401 })),
  isResponse: (x: unknown) => x instanceof Response,
}));
vi.mock("@/lib/fundamentals", () => ({ companyList: async () => register.list }));
import { GET } from "./route";

const get = (q: string) => GET(new Request(`http://x/api/lookup?q=${encodeURIComponent(q)}`));
beforeEach(() => { auth.ok = true; register.list = [{ symbol: "NKE", name: "Nike" }]; });

describe("GET /api/lookup", () => {
  it("turns a name into a ticker", async () => {
    const res = await get("Nike");
    expect(await res.json()).toEqual({ q: "Nike", matches: [{ symbol: "NKE", name: "Nike" }] });
    expect(res.headers.get("Cache-Control")).toContain("max-age=86400");
  });
  it("answers empty, and doesn't let that be cached, when the register can't be reached", async () => {
    register.list = [];
    const res = await get("Nike");
    expect(res.status).toBe(200);
    expect((await res.json()).matches).toEqual([]);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
  it("needs a signed-in member", async () => {
    auth.ok = false;
    expect((await get("Nike")).status).toBe(401);
  });
});
