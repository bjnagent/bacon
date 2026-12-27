"use client";

// Coming back to the app after a while. The shell calls refreshStale() when the
// app is shown again or a notification is tapped; whatever is on screen and has
// got old reads itself again, quietly, and keeps showing what it has meanwhile.

/** Older than this is worth reading again on the way back in. */
export const STALE_MS = 10 * 60_000;

const listeners = new Set<() => void>();

export function onRefreshStale(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function refreshStale(): void {
  listeners.forEach((fn) => fn());
}
