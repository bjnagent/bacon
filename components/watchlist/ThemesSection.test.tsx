// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppCtx, type AppApi } from "@/components/app/AppContext";
import type { ApiState } from "@/lib/client/api";
import type { ThemeRow } from "@/lib/types";
import ThemesSection from "./ThemesSection";

vi.mock("@/lib/native", () => ({ haptic: () => {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const app = { me: null, can: () => true, navigate: vi.fn() } as unknown as AppApi;
const none = { data: null, error: null, loading: false, refresh: async () => {}, setData: () => {} };

function Page() {
  const [data, setData] = useState<{ themes?: ThemeRow[] } | null>({ themes: [] });
  const themesApi = { ...none, data, setData } as ApiState<{ themes?: ThemeRow[] }>;
  return <AppCtx.Provider value={app}><ThemesSection themesApi={themesApi} settingsApi={none} /></AppCtx.Provider>;
}

it("removes the saved theme, not its temporary id, when it is turned off while still saving", async () => {
  let saved: (r: Response) => void = () => {};
  const removed: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") { removed.push(JSON.parse(String(init.body))); return Promise.resolve(new Response("{}")); }
    return new Promise<Response>((resolve) => { saved = resolve; });
  }));
  render(<Page />);
  fireEvent.change(screen.getByRole("textbox", { name: "Add a theme" }), { target: { value: "Grid storage" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  fireEvent.click(await screen.findByRole("button", { name: "Grid storage" }));
  expect(screen.queryByRole("button", { name: "Grid storage" })).toBeNull();
  expect(removed).toEqual([]);
  saved(new Response(JSON.stringify({ theme: { id: "real", label: "Grid storage", created_at: "2026-12-27T00:00:00Z" } })));
  await waitFor(() => expect(removed).toEqual([{ id: "real" }]));
  expect(screen.queryByRole("button", { name: "Grid storage" })).toBeNull();
});
