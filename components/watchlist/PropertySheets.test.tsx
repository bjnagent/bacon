// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { HoldingSheet } from "./PropertySheets";
import type { Holding, Market } from "./propertyLogic";

afterEach(cleanup);

const home: Holding = { id: "h", label: "Terrace", market_key: "au-nsw", purchase_price: 400_000, purchase_date: "2003-05-01", valuation: null };
const market: Market = {
  key: "au-nsw", label: "NSW (Sydney) — dwellings", country: "AU", currency: "AUD", unit: "price", source: "ABS mean dwelling price",
  stats: { latest: { date: "2026-09-30", close: 1_200_000 }, qoqPct: 1, yoyPct: 4, spark: [1, 2] },
};
const open = (m: Market) => render(<HoldingSheet h={home} market={m} onClose={() => {}} onRemoved={() => {}} />);

it("says why a home has no estimate: bought before the index starts, or no index today", () => {
  open(market);
  expect(screen.getByText(/starts after you bought it/)).toBeTruthy();
  cleanup();
  open({ ...market, stats: null });
  expect(screen.getByText(/isn’t available/)).toBeTruthy();
});
