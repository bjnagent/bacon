import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) } }) }));
import { proxy } from "./proxy";

const go = (path: string) => proxy(new NextRequest(`http://localhost${path}`));

describe("proxy", () => {
  it("sends an address that can't be read to Search instead of failing", async () => {
    const res = await go("/analyze/%");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/analyze");
  });
  it("lets an ordinary encoded name through", async () => {
    expect((await go("/analyze/USD%2FJPY")).headers.get("location")).toBeNull();
  });
});
