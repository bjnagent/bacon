// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { MeState } from "./AppContext";
import TrialNote, { trialEnds } from "./TrialNote";

const me = (source: "trial" | "free", trialEndsAt: string | null, trialDaysLeft: number | null) =>
  ({ user: { id: "u1", email: null }, plan: { source, trialEndsAt }, trialDaysLeft }) as unknown as MeState;
const show = (m: MeState) => { render(<TrialNote me={m} onOpen={vi.fn()} />); return screen.queryByRole("button")?.textContent ?? null; };

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("trialEnds", () => {
  const now = new Date(2026, 11, 27, 20, 0);
  const ends = (day: number, hour: number, left: number) => trialEnds(me("trial", new Date(2026, 11, day, hour).toISOString(), left), now);
  it("counts by the calendar, only in the last two days", () => {
    expect(ends(27, 23, 1)).toBe("today");
    expect(ends(28, 9, 1)).toBe("tomorrow");
    expect(ends(29, 19, 2)).toBe("in 2 days");
    expect(ends(30, 21, 4)).toBeNull();
  });
});

describe("TrialNote", () => {
  it("says when the trial ends and what happens then", () => {
    expect(show(me("trial", new Date(Date.now() + 60_000).toISOString(), 1))).toMatch(/^Trial ends (today|tomorrow), then you’re on Free\.$/);
  });
  it("is silent earlier in the trial, and for someone who never had one here", () => {
    expect(show(me("trial", new Date(Date.now() + 5 * 86_400_000).toISOString(), 5))).toBeNull();
    cleanup();
    localStorage.clear();
    expect(show(me("free", null, null))).toBeNull();
  });
  it("says once that it has ended", () => {
    show(me("trial", new Date(Date.now() + 5 * 86_400_000).toISOString(), 5));
    cleanup();
    expect(show(me("free", null, null))).toBe("Your trial has ended. You’re on Free now.");
    cleanup();
    expect(show(me("free", null, null))).toBeNull();
  });
});
