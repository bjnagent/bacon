// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PLANS, annualMonthly, formatPrice, type PlanId } from "@/lib/plans";
import { openPaywall, type PaywallRequest } from "@/lib/client/paywall";

const h = vi.hoisted(() => ({
  native: false,
  me: null as unknown,
  refreshMe: vi.fn(() => Promise.resolve()),
  startUpgrade: vi.fn((): Promise<string> => Promise.resolve("redirected")),
  restorePurchases: vi.fn(() => Promise.resolve(true)),
  track: vi.fn(),
}));
vi.mock("@/components/app/AppContext", () => ({ useApp: () => ({ me: h.me, refreshMe: h.refreshMe }) }));
vi.mock("@/lib/client/billing", () => ({ startUpgrade: h.startUpgrade, restorePurchases: h.restorePurchases }));
vi.mock("@/lib/native", () => ({ isNative: () => h.native, haptic: () => {}, openExternal: () => {} }));
vi.mock("@/lib/track", () => ({ track: h.track }));

import PaywallSheet from "./PaywallSheet";

const me = (source: string, plan: PlanId) => ({ plan: { source, plan } });
function open(req?: PaywallRequest) {
  render(<PaywallSheet />);
  act(() => openPaywall(req));
}

beforeEach(() => { vi.clearAllMocks(); h.native = false; h.me = me("free", "free"); });
afterEach(cleanup);

describe("PaywallSheet", () => {
  it("states why it opened, marks the plan that fixes it and logs the reason", () => {
    open({ reason: "feature", feature: "redteam", suggested: "desk" });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Red team is part of Desk");
    expect(screen.getByRole("columnheader", { name: /^Desk\s*, suggested/ })).toBeTruthy();
    expect(screen.getAllByRole("row")[1].textContent).toMatch(/^Red team/);
    expect(h.track).toHaveBeenCalledWith("view", "paywall", "redteam");
  });

  it("starts on yearly prices and switches to monthly", () => {
    open();
    expect(screen.getByText(formatPrice(annualMonthly("pro")))).toBeTruthy();
    expect(screen.getByText(`${formatPrice(PLANS.pro.price.annual)} billed yearly`)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Monthly" }));
    expect(screen.getByText(formatPrice(PLANS.pro.price.monthly))).toBeTruthy();
    expect(screen.queryByText(/billed yearly/)).toBeNull();
  });

  it("starts checkout for the chosen plan and interval", async () => {
    open();
    fireEvent.click(screen.getByRole("tab", { name: "Monthly" }));
    fireEvent.click(screen.getByRole("button", { name: "Get Desk" }));
    await waitFor(() => expect(h.startUpgrade).toHaveBeenCalledWith("desk", "month", h.me));
    expect(h.track).toHaveBeenCalledWith("action", "upgrade-start", "desk:month");
    // Sent to checkout: the sheet stays put, and the other plan can't be started too.
    expect((screen.getByRole("button", { name: "Get Pro" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("refreshes the account and closes after an in-app purchase", async () => {
    h.native = true;
    h.startUpgrade.mockResolvedValueOnce("purchased");
    open();
    fireEvent.click(screen.getByRole("button", { name: "Get Pro" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.refreshMe).toHaveBeenCalled();
  });

  it("can be tried again after a cancelled purchase", async () => {
    h.startUpgrade.mockResolvedValueOnce("cancelled");
    open();
    fireEvent.click(screen.getByRole("button", { name: "Get Pro" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Get Desk" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("offers a trial member Pro as something to keep", () => {
    h.me = me("trial", "pro");
    open();
    expect(screen.getByRole("button", { name: "Keep Pro" })).toBeTruthy();
  });

  it("shows a subscriber their own plan with nothing to buy", () => {
    h.me = me("subscription", "pro");
    open();
    expect(within(screen.getByRole("columnheader", { name: /^Pro/ })).queryByRole("button")).toBeNull();
    expect(screen.getByText("Your plan")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /^Desk\s*, suggested/ })).toBeTruthy();
  });

  it("restores purchases and gives Apple's terms only in the iOS app", async () => {
    open();
    expect(screen.queryByRole("button", { name: "Restore purchases" })).toBeNull();
    expect(screen.queryByText(/Apple ID/)).toBeNull();
    cleanup();
    h.native = true;
    open();
    expect(screen.getByText(/charged to your Apple ID/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore purchases" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.restorePurchases).toHaveBeenCalledWith(h.me);
    expect(h.refreshMe).toHaveBeenCalled();
  });
});
