// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { AgedBrief as Aged, AgedIdea } from "@/lib/agedBrief";
import { AgedBrief } from "./AgedBrief";
import { PlanCards, PlanTable } from "./PlanTable";

const on = vi.hoisted(() => ({ email: false, APP_STORE_URL: "" }));
vi.mock("@/lib/email", () => ({ emailEnabled: () => on.email }));
vi.mock("./site", async (real) => ({ ...(await real<object>()), get APP_STORE_URL() { return on.APP_STORE_URL; } }));

beforeEach(() => { Object.assign(on, { email: false, APP_STORE_URL: "" }); });
afterEach(cleanup);

describe("the plans", () => {
  it("list the morning email and push alerts only once they can be delivered", () => {
    const view = render(<PlanTable />);
    expect(screen.queryByRole("rowheader", { name: /Morning email|Push alerts/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/iPhone|price you set/);
    view.unmount();
    Object.assign(on, { email: true, APP_STORE_URL: "https://apps.apple.com/app/x" });
    render(<PlanTable />);
    expect(screen.getAllByRole("rowheader", { name: /Morning email|Push alerts/ })).toHaveLength(2);
  });

  it("say on each button what it starts", () => {
    for (const Plans of [PlanTable, PlanCards]) {
      const { container, unmount } = render(<Plans />);
      expect(within(container).getAllByRole("link").map((a) => a.textContent)).toEqual(["Create free account", "Try Pro for 7 days", "Start with a Pro trial"]);
      unmount();
    }
  });
});

describe("the past brief on the landing page", () => {
  const idea = (id: string, verb: string, move: number, outcome: AgedIdea["outcome"]): AgedIdea => ({ id, name: id, ticker: "", verb, hook: "", thesis: "", kill: "", move, outcome });
  const brief: Aged = {
    briefDate: "2026-11-27", days: 30, headline: "Power is short", read: null, asOf: "2026-12-24", bench: -0.4, directional: 2, right: 1,
    ideas: [idea("Risen", "Avoid", 2.8, "wrong"), idea("Fallen", "Avoid", -3.1, "right"), idea("Watched", "Watch", 4, "watch")],
  };

  it("colours an idea by whether the call was right, not by which way the price went", () => {
    const { container } = render(<AgedBrief brief={brief} />);
    expect([...container.querySelectorAll("i[data-dir]")].map((b) => [b.getAttribute("data-dir"), b.getAttribute("data-outcome")]))
      .toEqual([["up", "wrong"], ["down", "right"], ["up", "watch"]]);
    expect(container.querySelector(".is-up, .is-down")).toBeNull();
    expect(screen.getByText("+2.8%")).toBeTruthy();
    expect(screen.getByText(/1 of 2 calls has gone/)).toBeTruthy();
  });
});
