// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { AppCtx, type AppApi } from "@/components/app/AppContext";
import type { Feature } from "@/lib/plans";
import AlertSettings from "./AlertSettings";

const settings = {
  scout_interval_minutes: 1440, last_sweep_at: null, news_source: "All", news_focus: "",
  brief_email_enabled: false, watch_enabled: true, voices: "@a, @b, @c", push_enabled: true,
  timezone: null, onboarded_at: null, updated_at: null,
};

const site = vi.hoisted(() => ({ APP_STORE_URL: "", emailReady: true, native: false }));
vi.mock("@/components/marketing/site", () => site);
vi.mock("./useNative", () => ({ useIsNative: () => site.native }));
vi.mock("@/lib/clientCache", () => ({
  cachedJson: () => Promise.resolve({ settings, emailReady: site.emailReady }),
  invalidate: vi.fn(),
}));
const openPaywall = vi.fn();
vi.mock("@/lib/client/paywall", () => ({ openPaywall: (r: unknown) => openPaywall(r) }));
const toastError = vi.fn();
vi.mock("@/components/ui/Toast", () => {
  const toast = Object.assign(vi.fn(), { error: (...a: unknown[]) => toastError(...a), info: vi.fn() });
  return { toast, Toaster: () => null, dismiss: vi.fn() };
});

function renderWith(features: Feature[] | null) {
  const app = {
    can: (f: Feature) => features == null || features.includes(f),
    me: features ? { plan: { plan: "free" } } : null,
  } as unknown as AppApi;
  const setVoicesOpen = vi.fn();
  render(
    <AppCtx.Provider value={app}>
      <AlertSettings title="Brief & alerts" voicesOpen={false} setVoicesOpen={setVoicesOpen} />
    </AppCtx.Provider>,
  );
  return { setVoicesOpen };
}

const sw = (name: string) => screen.findByRole("switch", { name }) as Promise<HTMLInputElement>;

beforeEach(() => {
  openPaywall.mockReset();
  toastError.mockReset();
  Object.assign(site, { APP_STORE_URL: "", emailReady: true, native: false });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("AlertSettings", () => {
  it("shows saved values as switches when the plan includes them", async () => {
    vi.stubGlobal("fetch", vi.fn());
    renderWith(null);
    expect((await sw("Daily personal brief")).checked).toBe(true);
    expect((await sw("Alerts when an idea breaks")).checked).toBe(true);
    expect((await sw("Morning email")).checked).toBe(false);
    expect(screen.getByText("@a, @b +1")).toBeTruthy();
  });

  it("saves a toggle with a PATCH and keeps the new value", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })));
    vi.stubGlobal("fetch", fetchMock);
    renderWith(null);
    fireEvent.click(await sw("Morning email"));
    expect((await sw("Morning email")).checked).toBe(true);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/settings");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ brief_email_enabled: true });
    expect(toastError).not.toHaveBeenCalled();
  });

  it("rolls back and says so when the save fails", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: "nope" }), { status: 500 }))));
    renderWith(null);
    fireEvent.click(await sw("Alerts when an idea breaks"));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect((await sw("Alerts when an idea breaks")).checked).toBe(true);
    expect(String(toastError.mock.calls[0][0])).toMatch(/Couldn't save idea alerts/);
  });

  it("rolls back silently on a 402 — the paywall is the message", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: "Paid", code: "upgrade_required", reason: "feature", feature: "email_brief" }), { status: 402 }))));
    renderWith(null);
    fireEvent.click(await sw("Morning email"));
    await waitFor(() => expect((screen.getByRole("switch", { name: "Morning email" }) as HTMLInputElement).checked).toBe(false));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("turns paid rows into paywall doors on a plan without them", async () => {
    vi.stubGlobal("fetch", vi.fn());
    renderWith(["house_brief"]);
    const row = (await screen.findByText("Alerts when an idea breaks")).closest("button")!;
    expect(screen.queryByRole("switch", { name: "Alerts when an idea breaks" })).toBeNull();
    fireEvent.click(row);
    expect(openPaywall).toHaveBeenCalledWith(expect.objectContaining({ reason: "feature", feature: "kill_watch", suggested: "pro" }));
  });

  it("offers no email and no push alerts while neither can be delivered", async () => {
    site.emailReady = false;
    vi.stubGlobal("fetch", vi.fn());
    renderWith(null);
    await sw("Daily personal brief");
    expect(screen.queryByText("Morning email")).toBeNull();
    expect(screen.queryByText("Push notifications")).toBeNull();
    expect(document.body.textContent).not.toMatch(/iPhone|price/);
  });

  it("points to the iPhone app for push on the web, without a switch", async () => {
    site.APP_STORE_URL = "https://apps.apple.com/app/x";
    vi.stubGlobal("fetch", vi.fn());
    renderWith(null);
    await sw("Daily personal brief");
    expect(screen.queryByRole("switch", { name: "Push notifications" })).toBeNull();
    expect(screen.getByText(/iPhone app/)).toBeTruthy();
  });

  it("doesn’t offer push as a switch on a plan that never sends it", async () => {
    site.APP_STORE_URL = "https://apps.apple.com/app/x";
    vi.stubGlobal("fetch", vi.fn());
    renderWith(["house_brief"]);
    await screen.findByText("Daily personal brief");
    expect(screen.queryByText("Push notifications")).toBeNull();
    cleanup();
    site.native = true;
    renderWith(["house_brief"]);
    fireEvent.click((await screen.findByText("Push notifications")).closest("button")!);
    expect(openPaywall).toHaveBeenCalledWith(expect.objectContaining({ feature: "push_alerts", suggested: "pro" }));
    cleanup();
    renderWith(null);
    expect(await sw("Push notifications")).toBeTruthy();
  });
});
