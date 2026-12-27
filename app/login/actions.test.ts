// Choosing a new password after an emailed link: the link has to be recent.

import { beforeEach, describe, expect, it, vi } from "vitest";

const updateUser = vi.fn();
let claims: Record<string, unknown> | null;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getClaims: async () => ({ data: claims && { claims } }), updateUser } }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));

import { updatePasswordAction } from "./actions";

const submit = () => {
  const form = new FormData();
  form.set("password", "correct horse");
  return updatePasswordAction({ message: null }, form);
};
const link = (minutesAgo: number) => [{ method: "recovery", timestamp: Date.now() / 1000 - minutesAgo * 60 }];

beforeEach(() => { updateUser.mockReset(); updateUser.mockResolvedValue({ error: null }); });

describe("updatePasswordAction", () => {
  it("saves the new password after a reset link", async () => {
    claims = { sub: "u1", amr: link(2) };
    await expect(submit()).rejects.toThrow("redirect /");
    expect(updateUser).toHaveBeenCalledWith({ password: "correct horse" });
  });

  it("changes nothing in a session that didn't just open a link", async () => {
    claims = { sub: "u1", amr: link(90) };
    expect((await submit()).message).toMatch(/expired/);
    claims = null;
    expect((await submit()).message).toMatch(/expired/);
    expect(updateUser).not.toHaveBeenCalled();
  });
});
