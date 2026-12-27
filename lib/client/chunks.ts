"use client";

// Most screens' code is downloaded after the first paint. That fails with no
// connection, and when a release has replaced the files an open page still asks
// for. Asking again can't fix the second one: only a new page knows the new files.

export const isChunkError = (e: unknown): boolean => e instanceof Error && e.name === "ChunkLoadError";

const RELOADED = "bacon-reloaded";

/** Reload for the new files, once a session: if that didn't help, doing it again won't. */
export function reloadOnce(): void {
  try {
    if (sessionStorage.getItem(RELOADED)) return;
    sessionStorage.setItem(RELOADED, "1");
  } catch { return; /* storage blocked: it couldn't tell the first time from the tenth */ }
  window.location.reload();
}
