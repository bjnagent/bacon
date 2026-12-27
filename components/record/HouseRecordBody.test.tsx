// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import { summarise, type PublicCall } from "@/lib/houseRecord";
import { HouseRecordBody } from "./HouseRecordBody";

// The public record's promises, checked against what actually renders.

const call = (p: Partial<PublicCall>): PublicCall => ({
  instrument: "X", action: "buy", source: "brief", conviction: 3, targetText: null,
  calledAt: "2026-08-01", horizonDate: "2026-11-01",
  actualPct: null, benchPct: null, hit: null, settled: false, ...p,
});

const priced = [
  call({ instrument: "NVDA", calledAt: "2026-08-20", actualPct: 21.4, benchPct: 6.1, hit: true, settled: true }),
  call({ instrument: "XOM", calledAt: "2026-08-12", actualPct: -3.2, benchPct: 2.2, hit: false, settled: true }),
  call({ instrument: "TSLA", action: "avoid", calledAt: "2026-08-05", actualPct: 14, benchPct: 4.1, hit: false, settled: false, horizonDate: "2027-01-09" }),
  call({ instrument: "SG HDB", source: "property", calledAt: "2026-07-30", actualPct: 1.2, benchPct: null, hit: true, settled: true }),
];
// Three more like XOM: enough settled calls for the pictures to be drawn.
const drawn = [...priced, ...["CVX", "COP", "OXY"].map((instrument) => call({ instrument, calledAt: "2026-08-12", actualPct: -3.2, benchPct: 2.2, hit: false, settled: true }))];
const live = call({ instrument: "SECRET", calledAt: "2026-10-08" });
const all = [...priced, live];

afterEach(cleanup);

const TODAY = "2026-10-11";
const show = (calls: PublicCall[], filed = all) => render(<HouseRecordBody configured summary={summarise(filed)} calls={calls} today={TODAY} />);
const table = () => screen.getByRole("table", { name: /every call old enough to price/i });

/** The name on a row, without the letter on its tile. */
const nameIn = (h: HTMLElement) => { const c = h.cloneNode(true) as HTMLElement; c.querySelectorAll("[aria-hidden]").forEach((x) => x.remove()); return c.textContent; };

describe("HouseRecordBody", () => {
  it("lists every priced call, wrong ones included, and offers no way to filter or sort by result", () => {
    show(priced);
    expect(within(table()).getAllByRole("rowheader").map(nameIn)).toEqual(["NVDA", "XOM", "TSLA", "SG HDB"]);
    expect(within(table()).getAllByText("Wrong")).toHaveLength(1);
    expect(within(table()).getAllByText("Right")).toHaveLength(2);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens with the score, from settled calls only", () => {
    show(priced);
    // TSLA is priced but still open, so it is in the table and not in the score.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("2 of 3 calls went the right way");
    expect(screen.getByText("still open", { exact: false }).textContent).toBe("1 still open");
  });

  it("doesn't let one early win hide the open calls that are losing", () => {
    const open = (instrument: string, actualPct: number) => call({ instrument, calledAt: "2026-08-20", horizonDate: "2027-01-09", actualPct, benchPct: -6, hit: actualPct > 0 });
    const early = [call({ instrument: "CL=F", actualPct: 7.4, benchPct: -2, hit: true, settled: true }), open("T", 6.3), open("TSM", -21), open("FLEX", -25.4), open("ASML", -15)];
    show(early, early);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("1 call settled, 4 still open");
    expect(screen.getByText(/It went the right way/).textContent).toMatch(/Of the 4 open calls, 1 is going the right way so far\.$/);
  });

  it("labels an unsettled call as open", () => {
    show(priced);
    expect(within(table()).getAllByRole("cell", { name: "Open until Jan 9" })).toHaveLength(1);
  });

  it("never renders a live (unpriced) call, even if one is passed in; it is counted instead", () => {
    const { container } = show(all);
    expect(container.innerHTML).not.toContain("SECRET");
    expect(screen.getByText(/1 newer call is filed but not graded yet/)).toBeTruthy();
  });

  it("lists a call that names nothing to price once it is as old as the rest, and says it wasn't counted", () => {
    const basket = (calledAt: string) => call({ instrument: "Copper producers", gradedSymbol: "void", calledAt });
    show([...priced, basket("2026-08-02"), basket("2026-10-01")]);
    expect(within(table()).getAllByRole("rowheader", { name: "Copper producers" })).toHaveLength(1);
    expect(screen.getByText(/1 that names no single thing to price/)).toBeTruthy();
  });

  it("lists an old call no price was found for, and doesn't count it as a newer one", () => {
    const lost = call({ instrument: "LOST", calledAt: "2026-08-03", horizonDate: "2027-02-01" });
    show([...priced, lost], [...all, lost]);
    const row = within(table()).getByRole("rowheader", { name: /LOST/ }).closest("tr")!;
    expect(within(row).getByText("No price yet")).toBeTruthy();
    expect(screen.getByText(/1 newer call is filed but not graded yet/)).toBeTruthy();
  });

  it("never shows a target or any other level", () => {
    const { container } = show([...priced.slice(1), { ...priced[0], targetText: "base $212.50 by March" }]);
    expect(container.innerHTML).not.toContain("212.50");
    expect(container.innerHTML).not.toMatch(/target/i);
  });

  it("compares with the S&P 500 only over calls that have a comparison", () => {
    show(priced);
    // NVDA +21.4 and XOM −3.2 against +6.1 and +2.2; the property call is in neither side.
    expect(screen.getByText(/The names it said to buy moved/).textContent).toMatch(/moved \+9\.1% on average; the S&P\s500 moved \+4\.2%/);
  });

  it("reports calls to avoid on their own, so a good one doesn't read as a loss", () => {
    const avoid = call({ instrument: "TLT", action: "avoid", calledAt: "2026-08-10", actualPct: -8, benchPct: 1, hit: true, settled: true });
    show([...drawn, avoid]);
    const said = screen.getByText(/The names it said to buy moved/).textContent!;
    expect(said).toMatch(/The names it said to buy moved \+1\.7% on average; the S&P\s500 moved \+3\.0% over the same days\./);
    expect(said).toMatch(/The one name it said to avoid or sell moved \u22128\.0%; the S&P\s500 moved \+1\.0% over the same days\./);
    expect(screen.getByText(/5 calls, \$50,000 in all/)).toBeTruthy();
  });

  it("draws nothing for a handful of calls, whichever way they went", () => {
    show(priced);
    expect(screen.queryByRole("img")).toBeNull();
    expect(table()).toBeTruthy();
  });

  it("draws the settled calls that have a comparison, and says which don't", () => {
    show(drawn);
    expect(screen.getByText(/5 calls, \$50,000 in all/)).toBeTruthy();
    expect(screen.getByText(/1 property call isn't drawn/)).toBeTruthy();
  });

  it("describes the rules as they are: repeats aren't filed, and foreign shares keep their own currency", () => {
    show(priced);
    const method = screen.getByRole("region", { name: "How grading works" });
    expect(method.textContent).toMatch(/Saying the same thing again while that call is open doesn't save another/);
    expect(method.textContent).toMatch(/outside the US are measured in their own currency/);
    expect(method.textContent).not.toMatch(/Every idea in a brief|within two weeks/);
  });

  it("gives the picture a text alternative that points at the table", () => {
    show(drawn);
    expect(screen.getByRole("img", { name: /5 settled calls placed by how each finished against the S&P 500.*1 ahead, 4 behind.*listed in the table/ })).toBeTruthy();
  });

  it("says plainly when the record isn't live, and never shows another account's calls", () => {
    render(<HouseRecordBody configured={false} summary={null} calls={priced} today={TODAY} />);
    expect(screen.getByRole("heading", { level: 1, name: "The house record isn't live yet" })).toBeTruthy();
    expect(screen.queryByText("NVDA")).toBeNull();
  });

  it("owns up when the record can't be loaded", () => {
    render(<HouseRecordBody configured summary={null} calls={[]} today={TODAY} />);
    expect(screen.getByRole("heading", { level: 1, name: "The record couldn't be loaded just now" })).toBeTruthy();
  });

  it("explains an empty record instead of showing zeros", () => {
    show([], [live]);
    expect(screen.getByText("Nothing graded yet")).toBeTruthy();
    expect(screen.getByText(/1 call filed and waiting/)).toBeTruthy();
  });
});
