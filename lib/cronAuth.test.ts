import { afterEach, describe, expect, it, vi } from "vitest";
import { isCronRequest } from "./cronAuth";

const asked = (authorization?: string) => isCronRequest(new Request("https://bacon.test/api/cron/x", { headers: authorization ? { authorization } : {} }));

describe("isCronRequest", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("takes the secret as a bearer token and nothing else", () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect(asked("Bearer s3cret")).toBe(true);
    for (const wrong of [undefined, "s3cret", "Bearer s3cre", "Bearer s3cret2", "bearer s3cret"]) expect(asked(wrong)).toBe(false);
  });
  it("lets nobody in while the secret is unset", () => {
    vi.stubEnv("CRON_SECRET", "");
    expect(asked()).toBe(false);
    expect(asked("Bearer ")).toBe(false);
    expect(asked("Bearer undefined")).toBe(false);
  });
});
