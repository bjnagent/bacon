// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppCtx, type AppApi } from "@/components/app/AppContext";
import { Toaster } from "@/components/ui";
import { useUnfollow } from "./useUnfollow";

vi.mock("@/lib/native", () => ({ haptic: () => {} }));

const NVDA = { id: "old", symbol: "NVDA", asset_class: "Equity / Stock", thesis: "Data centres keep buying", conviction: 4, note: "" };
let sent: { url: string; body: unknown }[];
let refuse: boolean;

beforeEach(() => {
  sent = []; refuse = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== "PATCH") return new Response(JSON.stringify({ items: [{ ...NVDA, id: "new", thesis: "", conviction: 0 }] }));
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return refuse ? new Response(JSON.stringify({ error: "no" }), { status: 500 }) : new Response("{}");
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Unfollow() {
  const unfollow = useUnfollow();
  return <button onClick={() => void unfollow("NVDA", "Equity / Stock", "Nvidia")}>Unfollow</button>;
}

function mount(watchlist: unknown[] = [NVDA]) {
  const app = {
    watchlist, untrackSymbol: vi.fn(async () => true), trackSymbol: vi.fn(async () => true), refreshWatchlist: vi.fn(async () => {}),
  } as unknown as AppApi;
  // The button goes with the unfollow, as a card or sheet does.
  const view = render(<AppCtx.Provider value={app}><Unfollow /><Toaster /></AppCtx.Provider>);
  return { app, leave: () => view.rerender(<AppCtx.Provider value={app}><Toaster /></AppCtx.Provider>) };
}

describe("unfollowing", () => {
  it("offers an Undo that brings the notes back, even once the button has gone", async () => {
    const { app, leave } = mount();
    fireEvent.click(screen.getByText("Unfollow"));
    expect(await screen.findByText("Stopped following Nvidia")).toBeTruthy();
    leave();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(app.refreshWatchlist).toHaveBeenCalled());
    expect(app.trackSymbol).toHaveBeenCalledWith("NVDA", "Equity / Stock");
    expect(sent).toEqual([{ url: "/api/watchlist/new", body: { thesis: "Data centres keep buying", conviction: 4 } }]);
  });

  it("says when the notes didn't come back, and can try again", async () => {
    refuse = true;
    mount();
    fireEvent.click(screen.getByText("Unfollow"));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Your notes didn’t come back with it.")).toBeTruthy();
    refuse = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual(sent[0]);
  });

  it("has nothing to save back for a name with no notes", async () => {
    const { app } = mount([{ ...NVDA, thesis: "", conviction: 0 }]);
    fireEvent.click(screen.getByText("Unfollow"));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(app.trackSymbol).toHaveBeenCalled());
    expect(sent).toEqual([]);
  });
});
