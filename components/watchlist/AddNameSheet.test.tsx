// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppCtx, type AppApi } from "@/components/app/AppContext";
import AddNameSheet from "./AddNameSheet";

const companies = vi.hoisted(() => ({ list: [] as { symbol: string; name: string }[] }));
vi.mock("@/lib/client/companies", () => ({ useCompanies: () => companies.list }));
vi.mock("@/lib/client/market", () => ({ useSeries: () => ({ loading: false, get: () => null }) }));
afterEach(() => { cleanup(); companies.list = []; });

function mount() {
  const trackSymbol = vi.fn(async () => true);
  render(
    <AppCtx.Provider value={{ watchlist: [], me: null, isTracked: () => false, trackSymbol } as unknown as AppApi}>
      <AddNameSheet open onClose={() => {}} />
    </AppCtx.Provider>,
  );
  const input = screen.getByLabelText("Company, ticker or pair") as HTMLInputElement;
  return { trackSymbol, input, type: (v: string) => fireEvent.change(input, { target: { value: v } }) };
}

describe("AddNameSheet", () => {
  it("turns a company name into its ticker before anything is tracked", async () => {
    companies.list = [{ symbol: "NKE", name: "Nike" }];
    const { trackSymbol, input, type } = mount();
    type("nike");
    expect(screen.getByRole("button", { name: "Choose Nike" })).toBeTruthy();
    fireEvent.submit(input.closest("form")!);
    expect(trackSymbol).not.toHaveBeenCalled();
    expect(input.value).toBe("NKE");
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(trackSymbol).toHaveBeenCalledWith("NKE", "Equity / Stock"));
  });

  it("tracks a typed pair as it is", async () => {
    const { trackSymbol, input, type } = mount();
    type("EUR/USD");
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(trackSymbol).toHaveBeenCalledWith("EUR/USD", "FX / Currency pair"));
  });
});
