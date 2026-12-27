// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PLANS, annualMonthly, formatPrice, type PlanId } from "@/lib/plans";
import { openPaywall, type PaywallRequest } from "@/lib/client/paywall";
import type { StorePrices } from "@/lib/client/purchases";

const h = vi.hoisted(() => ({
  native: false,
  me: null as unknown,
  refreshMe: vi.fn(() => Promise.resolve()),
  startUpgrade: vi.fn((): Promise<string> => Promise.resolve("redirected")),
  restorePurchases: vi.fn((): Promise<boolean> => Promise.resolve(true)),
  loadStorePrices: vi.fn((): Promise<StorePrices | null> => Promise.resolve(null)),
  track: vi.fn(),
}));
vi.mock("@/components/app/AppContext", () => ({ useApp: () => ({ me: h.me, refreshMe: h.refreshMe }) }));
vi.mock("@/lib/client/billing", () => ({ startUpgrade: h.startUpgrade, restorePurchases: h.restorePurchases, loadStorePrices: h.loadStorePrices }));
vi.mock("@/lib/native", () => ({ isNative: () => h.native, haptic: () => {}, openExternal: () => {} }));
vi.mock("@/lib/track", () => ({ track: h.track }));

import { Toaster } from "@/components/ui";
import PaywallSheet from "./PaywallSheet";

const me = (source: string, plan: PlanId, billingOpen = true) => ({ plan: { source, plan }, billingOpen });
const STORE: StorePrices = {
  pro: { month: { price: "S$17.98", perMonth: "S$17.98" }, year: { price: "S$142.98", perMonth: "S$11.92" } },
  desk: { month: { price: "S$54.98", perMonth: "S$54.98" }, year: null },
};
function open(req?: PaywallRequest) {
  render(<PaywallSheet />);
  act(() => openPaywall(req));
}

beforeEach(() => { vi.clearAllMocks(); h.native = false; h.me = me("free", "free"); h.loadStorePrices.mockResolvedValue(STORE); });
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
    fireEvent.click(await screen.findByRole("button", { name: "Get Pro" }));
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
    expect(await screen.findByText(/charged to your Apple ID/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore purchases" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.restorePurchases).toHaveBeenCalledWith(h.me);
    expect(h.refreshMe).toHaveBeenCalled();
  });

  it("says why a restore failed", async () => {
    h.native = true;
    h.restorePurchases.mockRejectedValueOnce(new Error("Couldn't reach the App Store. Check your connection and try again."));
    render(<><PaywallSheet /><Toaster /></>);
    act(() => openPaywall());
    fireEvent.click(screen.getByRole("button", { name: "Restore purchases" }));
    expect(await screen.findByText(/Couldn't reach the App Store/)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("says plans aren't open, with nothing to tap, while billing is off", () => {
    h.me = me("trial", "pro", false);
    open();
    expect(screen.getByText(/Paid plans aren’t open yet/).parentElement?.textContent).toBe("Paid plans aren’t open yet. You won’t be charged.");
    expect(screen.queryByRole("button", { name: /^(Get|Keep)/ })).toBeNull();
    expect(screen.queryByText(/Renews automatically/)).toBeNull();
  });

  describe("in the iOS app", () => {
    beforeEach(() => { h.native = true; });

    it("leads with what the App Store charges and leaves out a plan it doesn't sell", async () => {
      open();
      const pro = await screen.findByRole("columnheader", { name: /^Pro/ });
      expect(await within(pro).findByText("S$142.98")).toBeTruthy();
      expect(pro.textContent).toMatch(/S\$142\.98 a year.*Billed yearly, S\$11\.92 a month/);
      expect(screen.queryByRole("columnheader", { name: /^Desk/ })).toBeNull();
      expect(document.body.textContent).not.toMatch(/US dollars|\$1[0-9]\.99/);
      fireEvent.click(screen.getByRole("tab", { name: "Monthly" }));
      expect(screen.getByText("S$54.98")).toBeTruthy();
    });

    it("says plans aren't open when the App Store has nothing to sell", async () => {
      h.loadStorePrices.mockResolvedValue(null);
      open();
      expect(await screen.findByText(/Paid plans aren’t open yet/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Get/ })).toBeNull();
    });

    it("offers another try when the prices don't load", async () => {
      h.loadStorePrices.mockRejectedValueOnce(new Error("offline"));
      open();
      fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
      expect(await screen.findByText("S$142.98")).toBeTruthy();
    });
  });
});
