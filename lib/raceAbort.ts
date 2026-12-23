/**
 * Run something with a deadline, and actually cancel it when the deadline wins:
 * the work gets an abort signal, so a slow upstream stops running (and billing)
 * instead of finishing for nobody. Any failure is the fallback too.
 */
export function raceAbort<T>(make: (signal: AbortSignal) => Promise<T>, ms: number, fallback: T): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return make(ctrl.signal).catch(() => fallback).finally(() => clearTimeout(timer));
}
