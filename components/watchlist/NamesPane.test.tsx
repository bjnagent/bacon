// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppCtx, type AppApi } from "@/components/app/AppContext";
import { Toaster } from "@/components/ui";
import type { NameRow } from "./logic";
import type { MenuItem } from "./RowMenu";

// Only the notes and how they are saved are under test: the list is a button a row.
vi.mock("./NamesList", () => ({
  WIDE: "(min-width: 900px)", TableSkeleton: () => null,
  NamesList: ({ rows, menu }: { rows: NameRow[]; menu: (r: NameRow) => MenuItem[] }) => rows.map((r) => <button key={r.id} onClick={() => menu(r)[0].run()}>{`Notes ${r.symbol}`}</button>),
}));
vi.mock("./WorthALook", () => ({ default: () => null }));
vi.mock("./ThemesSection", () => ({ default: () => null }));
vi.mock("./AddNameSheet", () => ({ default: () => null, useWatchlistCap: () => ({ max: null, used: 1 }) }));

import NamesPane from "./NamesPane";

let refuse: boolean;
const sent: unknown[] = [];

const pane = () => {
  const app = {
    route: { tab: "watchlist" }, watchlist: [{ id: "n", symbol: "NVDA", asset_class: "Equity / Stock", thesis: "Old" }], watchlistLoaded: true,
    can: () => true, remaining: () => null, openName: vi.fn(), refreshWatchlist: vi.fn(),
  } as unknown as AppApi;
  return render(<AppCtx.Provider value={app}><NamesPane active addOpen={false} onAdd={() => {}} onAddClose={() => {}} onChecked={() => {}} refreshNonce={0} /><Toaster /></AppCtx.Provider>);
};
const thesis = () => screen.getByLabelText("Your thesis") as HTMLTextAreaElement;

beforeEach(() => {
  sessionStorage.clear();
  refuse = true;
  sent.length = 0;
  window.matchMedia = (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "PATCH") return new Response("{}");
    sent.push(JSON.parse(String(init.body)));
    return refuse ? new Response(JSON.stringify({ error: "no" }), { status: 500 }) : new Response("{}");
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps what was written when it doesn't save, says so, and sends it on another try", async () => {
  pane();
  fireEvent.click(await screen.findByText("Notes NVDA"));
  fireEvent.change(thesis(), { target: { value: "Data centres keep buying" } });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(await screen.findByText("That didn’t save. What you wrote is still here.")).toBeTruthy();

  fireEvent.click(screen.getByText("Notes NVDA"));
  expect(thesis().value).toBe("Data centres keep buying");
  expect(screen.getByText(/Your last change isn’t saved yet/)).toBeTruthy();

  refuse = false;
  fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]);
  await waitFor(() => expect(screen.queryByText(/isn’t saved yet/)).toBeNull());
  expect(sent).toEqual([{ thesis: "Data centres keep buying" }, { thesis: "Data centres keep buying" }]);
  expect(thesis().value).toBe("Data centres keep buying");
});

it("sends what didn't save once the person is back, after a reload or a sign-in", async () => {
  const before = pane();
  fireEvent.click(await screen.findByText("Notes NVDA"));
  fireEvent.change(thesis(), { target: { value: "Data centres keep buying" } });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await screen.findByText("That didn’t save. What you wrote is still here.");
  before.unmount();

  refuse = false;
  pane();
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]).toEqual({ thesis: "Data centres keep buying" });
  fireEvent.click(await screen.findByText("Notes NVDA"));
  expect(thesis().value).toBe("Data centres keep buying");
  await waitFor(() => expect(sessionStorage.getItem("bacon-unsaved-notes")).toBe("{}"));
});
