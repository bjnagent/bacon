import { describe, expect, it } from "vitest";
import { openedLinkRecently } from "./recentLink";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const at = (method: string, minutesAgo: number) => ({ method, timestamp: NOW / 1000 - minutesAgo * 60 });

describe("openedLinkRecently", () => {
  it("accepts a session that began with an emailed link in the last hour", () => {
    // "recovery", "magiclink" and "email/signup" come from the callback route,
    // "otp" from the confirm route, whatever the link was for.
    for (const method of ["otp", "recovery", "magiclink", "email/signup", "invite", "email_change"]) {
      expect(openedLinkRecently({ amr: [at(method, 5)] }, NOW)).toBe(true);
    }
  });

  it("refuses an old link, a password sign-in, and anything it can't read", () => {
    expect(openedLinkRecently({ amr: [at("otp", 61)] }, NOW)).toBe(false);
    expect(openedLinkRecently({ amr: [at("password", 1)] }, NOW)).toBe(false);
    expect(openedLinkRecently({ amr: [at("oauth", 1)] }, NOW)).toBe(false);
    expect(openedLinkRecently({ amr: ["otp"] }, NOW)).toBe(false);
    expect(openedLinkRecently({}, NOW)).toBe(false);
    expect(openedLinkRecently(null, NOW)).toBe(false);
  });
});
