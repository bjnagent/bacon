"use client";

import { useCallback, useSyncExternalStore } from "react";

export const DESKTOP = "(min-width: 900px)";

const hasMatchMedia = () => typeof window !== "undefined" && typeof window.matchMedia === "function";

/**
 * A media query as state. The server (and the hydration pass) assume
 * `serverValue`, then React re-renders with the real answer — no mismatch
 * warning, unlike reading window.innerWidth during render.
 */
export function useMedia(query: string, serverValue = false): boolean {
  const subscribe = useCallback((cb: () => void) => {
    if (!hasMatchMedia()) return () => {};
    const mq = window.matchMedia(query);
    mq.addEventListener("change", cb);
    return () => mq.removeEventListener("change", cb);
  }, [query]);
  return useSyncExternalStore(
    subscribe,
    () => (hasMatchMedia() ? window.matchMedia(query).matches : serverValue),
    () => serverValue,
  );
}
