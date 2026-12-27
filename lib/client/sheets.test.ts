// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeUrl, raiseSheet } from "./sheets";

const tick = () => new Promise((r) => setTimeout(r, 0));
const popped = () => new Promise((r) => window.addEventListener("popstate", () => setTimeout(r, 0), { once: true }));
const back = async () => { const p = popped(); window.history.back(); await p; };
const at = () => window.location.pathname;

/** A sheet as the component drives it: closing it lowers it. */
function openSheet() {
  const s = { up: true, onClose: vi.fn(() => s.close()), close: () => { s.up = false; h.lower(); } };
  const h = raiseSheet(s.onClose);
  return Object.assign(s, { isTop: h.isTop });
}

beforeEach(async () => {
  window.history.pushState(null, "", "/today");
  window.history.pushState(null, "", "/watchlist");
  await tick();
});
afterEach(async () => { document.documentElement.className = ""; await tick(); await tick(); });

describe("Back with a sheet open", () => {
  it("closes the sheet and stays on the page; the next Back leaves it", async () => {
    const s = openSheet();
    await tick();
    await back();
    expect(s.onClose).toHaveBeenCalledTimes(1);
    expect(at()).toBe("/watchlist");
    await back();
    expect(at()).toBe("/today");
  });

  it("closes only the top one of two", async () => {
    const chat = openSheet();
    await tick();
    const paywall = openSheet();
    await tick();
    await back();
    expect([chat.up, paywall.up]).toEqual([true, false]);
    await back();
    expect(chat.up).toBe(false);
    expect(at()).toBe("/watchlist");
  });

  it("costs no extra press after the sheet was closed another way", async () => {
    const s = openSheet();
    await tick();
    const landed = popped();
    s.close();
    await landed;
    await back();
    expect(at()).toBe("/today");
  });

  it("returns to the page a sheet was on after it opened another page", async () => {
    const s = openSheet();
    await tick();
    s.close();
    changeUrl("/analyze/NVDA");
    await tick();
    expect(at()).toBe("/analyze/NVDA");
    await back();
    expect(at()).toBe("/watchlist");
    await back();
    expect(at()).toBe("/today");
  });

  it("keeps a page opened just after the sheet closed", async () => {
    const s = openSheet();
    await tick();
    const landed = popped();
    s.close();
    await Promise.resolve(); // the step back is on its way, and hasn't landed
    changeUrl("/analyze/NVDA");
    await landed;
    expect(at()).toBe("/analyze/NVDA");
    await back();
    expect(at()).toBe("/watchlist");
  });

  it("leaves a sheet that opens as another closes alone", async () => {
    const search = openSheet();
    await tick();
    search.close();
    const chat = openSheet();
    await tick();
    expect(chat.up).toBe(true);
    const landed = popped();
    chat.close();
    await Promise.resolve();
    const next = openSheet();
    await landed;
    expect(next.up).toBe(true);
    await back();
    expect(next.up).toBe(false);
    expect(at()).toBe("/watchlist");
  });

  it("adds nothing to the history in the iOS app", async () => {
    document.documentElement.classList.add("is-native");
    const before = window.history.length;
    const s = openSheet();
    await tick();
    expect(window.history.length).toBe(before);
    s.close();
  });
});

describe("the page behind", () => {
  it("scrolls again once every sheet has closed, whatever the order", () => {
    const add = openSheet();
    const search = openSheet();
    expect(search.isTop()).toBe(true);
    add.close();
    expect(document.body.style.overflow).toBe("hidden");
    search.close();
    expect(document.body.style.overflow).toBe("");
  });
});
