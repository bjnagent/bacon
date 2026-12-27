"use client";

// What is true of all the open sheets together: which one is on top, the page
// held still behind them, where focus goes back to, and one history entry, so the
// browser's Back closes the top sheet and nothing else.
//
// There is one entry however many sheets are open. Closing the last sheet any
// other way steps back over it, and a page opened from a sheet takes its place
// (changeUrl), so Back never needs an extra press.

interface OpenSheet {
  close: () => void;
  /** What had focus when it opened, and gets it back. */
  from: Element | null;
}

const open: OpenSheet[] = [];
let pageOverflow = "";
let listening = false;

const MARK = "baconSheet";
/** The address the entry was added on: Back normally lands there again. */
let addedAt = "";
/** Our own step back is on its way. The browser finishes it later. */
let leaving = false;
let giveUp: ReturnType<typeof setTimeout> | undefined;
const waiting: (() => void)[] = [];

const onSheetEntry = () => !!(window.history.state as Record<string, unknown> | null)?.[MARK];

/** Make the history match the sheets that are open. Safe to call at any time. */
function sync() {
  // The iOS app (marked by app/layout) has no Back button and no swipe back:
  // nothing to catch.
  if (leaving || document.documentElement.classList.contains("is-native")) return;
  if (open.length) {
    addedAt = window.location.href;
    if (!onSheetEntry()) window.history.pushState({ [MARK]: true }, "");
  } else if (onSheetEntry()) {
    leaving = true;
    window.history.back();
    // A step that never lands must not leave every link waiting for it.
    giveUp = setTimeout(landed, 400);
  }
}
/** After React has closed or opened whatever this event asked for. */
const syncSoon = () => queueMicrotask(sync);

function landed() {
  if (!leaving) return;
  leaving = false;
  clearTimeout(giveUp);
  waiting.splice(0).forEach((go) => go());
  sync();
}

function onPop() {
  if (leaving) { landed(); return; }
  if (!open.length || onSheetEntry()) return;
  // More than one step back is another page, where none of these belong.
  const moved = window.location.href !== addedAt;
  (moved ? [...open].reverse() : open.slice(-1)).forEach((s) => s.close());
  syncSoon();
}

/** A sheet opened. `close` is what Back does to it while it is on top. `lower` answers with what to focus next. */
export function raiseSheet(close: () => void): { isTop: () => boolean; lower: () => Element | null } {
  if (!listening) { listening = true; window.addEventListener("popstate", onPop); }
  // Held once for all of them: sheets don't always close in the order they
  // opened, and each restoring its own copy left the page stuck.
  if (!open.length) { pageOverflow = document.body.style.overflow; document.body.style.overflow = "hidden"; }
  const me: OpenSheet = { close, from: document.activeElement };
  open.push(me);
  syncSoon();
  return {
    isTop: () => open[open.length - 1] === me,
    lower: () => {
      const i = open.indexOf(me);
      // The one above keeps focus. It was opened from this one, which is going,
      // so it takes over the place to return to.
      const above = open[i + 1];
      if (above) above.from = me.from;
      open.splice(i, 1);
      if (!open.length) document.body.style.overflow = pageOverflow;
      syncSoon();
      return above ? null : me.from;
    },
  };
}

/** Change the address without a page load. The one way the shell does it. */
export function changeUrl(path: string, replace = false): void {
  const go = () => {
    if (path === window.location.pathname + window.location.search) return;
    if (replace || onSheetEntry()) window.history.replaceState(null, "", path);
    else window.history.pushState(null, "", path);
    syncSoon();
  };
  // A page added before our step back lands would be the one it steps over.
  if (leaving) waiting.push(go); else go();
}
