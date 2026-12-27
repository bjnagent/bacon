// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiError, apiFetch } from "@/lib/client/api";
import Onboarding, { type Offers } from "./Onboarding";

vi.mock("@/lib/client/api", async (orig) => ({ ...(await orig<typeof import("@/lib/client/api")>()), apiFetch: vi.fn() }));
vi.mock("@/lib/client/companies", () => ({ useCompanies: () => [] }));
vi.mock("@/lib/track", () => ({ track: vi.fn() }));
vi.mock("@/lib/native", () => ({ haptic: () => {} }));

const PRO: Offers = { watch: true, email: false, personal: true };
const FREE: Offers = { watch: false, email: false, personal: false };
const assign = vi.fn();
type Init = { method?: string; body?: Record<string, unknown> };
/** Every call after it, as "METHOD url body". */
const sent = () => vi.mocked(apiFetch).mock.calls.map(([url, init]) => { const i = (init ?? {}) as Init; return `${i.method ?? "POST"} ${url} ${JSON.stringify(i.body ?? null)}`; });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

beforeEach(() => {
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("location", { assign });
  vi.mocked(apiFetch).mockImplementation(async (url, init) => {
    const body = ((init ?? {}) as Init).body ?? {};
    if (url === "/api/watchlist") return { item: { id: `id-${body.symbol}`, symbol: String(body.symbol).toUpperCase(), asset_class: body.asset_class, name: null } };
    if (url === "/api/themes") return { theme: { id: `id-${body.label}` } };
    return {};
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

/** Past the first two steps, picking nothing. */
async function toLast(offers: Offers) {
  render(<Onboarding next="/" offers={offers} />);
  press("Skip");
  await heading("Any big ideas you care about?");
  press("Skip");
  await heading("You’re set");
}

describe("picking names", () => {
  it("stops following what was unticked on the way back, whichever button leaves the step", async () => {
    render(<Onboarding next="/" offers={PRO} />);
    press("Apple"); press("Tesla"); press("Continue");
    await heading("Any big ideas you care about?");
    press("Back"); press("Tesla"); press("Continue");
    await waitFor(() => expect(sent()).toContain("DELETE /api/watchlist/id-TSLA null"));
    await heading("Any big ideas you care about?");
    press("Back"); press("Apple"); press("Skip");
    await waitFor(() => expect(sent()).toContain("DELETE /api/watchlist/id-AAPL null"));
    expect(sent().filter((x) => x.startsWith("POST"))).toHaveLength(2);
  });

  it("turns away a name it can't find when Add is tapped, beside the field", async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(new ApiError(422, { error: "Couldn’t find “asdfqwer zxcv”. Try the company’s full name or its ticker." }));
    render(<Onboarding next="/" offers={PRO} />);
    const field = screen.getByRole("textbox", { name: "Company or ticker" });
    fireEvent.change(field, { target: { value: "asdfqwer zxcv" } });
    press("Add");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Couldn’t find “asdfqwer zxcv”/);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByRole("group", { name: "Names you added" })).toBeNull();
  });

  it("calls an added name what the company is called", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ item: { id: "1", symbol: "D05.SI", asset_class: "Equity / Stock", name: "DBS Group Holdings" } });
    render(<Onboarding next="/" offers={PRO} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Company or ticker" }), { target: { value: "dbs" } });
    press("Add");
    expect(await screen.findByRole("button", { name: "DBS Group Holdings" })).toBeTruthy();
    press("Continue");
    await heading("Any big ideas you care about?");
    expect(sent()).toHaveLength(1); // already saved, so not sent again
  });

  it("says a full list beside the button, and tries again once the picks change", async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(new ApiError(402, { error: "You're tracking 5 of 5 names on Free.", code: "upgrade_required" }));
    render(<Onboarding next="/" offers={FREE} />);
    press("Apple"); press("Continue");
    const said = await screen.findByText(/You're tracking 5 of 5 names on Free/);
    expect(screen.getByRole("contentinfo").contains(said)).toBe(true);
    press("Apple"); press("Tesla");
    expect(screen.queryByText(/5 of 5/)).toBeNull();
    press("Continue");
    await waitFor(() => expect(sent().filter((x) => x.includes("TSLA"))).toHaveLength(1));
  });
});

describe("the last step", () => {
  it("offers the daily check, switched on, and saves it", async () => {
    await toLast(PRO);
    expect((screen.getByRole("switch", { name: "Tell me when an idea looks wrong" }) as HTMLInputElement).checked).toBe(true);
    press("Open Bacon");
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    expect(sent()).toEqual(['PATCH /api/settings {"watch_enabled":true}', 'PATCH /api/settings {"onboarded_at":true}']);
  });

  it("offers the email only when one can arrive, and never a phone alert", async () => {
    await toLast(PRO);
    expect(screen.queryByRole("switch", { name: /email/i })).toBeNull();
    expect(document.body.textContent).not.toMatch(/iPhone|push|price you set/i);
    cleanup();
    await toLast({ ...PRO, email: true });
    fireEvent.click(screen.getByRole("switch", { name: "Email me my brief" }));
    press("Open Bacon");
    await waitFor(() => expect(sent()).toContain('PATCH /api/settings {"watch_enabled":true,"brief_email_enabled":false}'));
  });

  it("offers nothing a plan would refuse, and still finishes", async () => {
    await toLast(FREE);
    expect(screen.queryByRole("switch")).toBeNull();
    press("Open Bacon");
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    expect(sent()).toEqual(['PATCH /api/settings {"onboarded_at":true}']);
  });

  it("finishes when the plan ended while the page was open, but not when saving failed", async () => {
    await toLast(PRO);
    vi.mocked(apiFetch).mockRejectedValueOnce(new ApiError(500, { error: "Couldn't save that. Try again." }));
    press("Open Bacon");
    expect(await screen.findByText("Couldn't save that. Try again.")).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
    vi.mocked(apiFetch).mockRejectedValueOnce(new ApiError(402, { error: "This is part of a paid plan.", code: "upgrade_required" }));
    press("Open Bacon");
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
  });
});
