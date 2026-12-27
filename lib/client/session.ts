"use client";

const AT_KEY = "bacon-signin-at";

/**
 * The session ended while the app was open. Go and sign in, then come back to
 * this page. A full page load on purpose: it is the only way out inside the iOS
 * app, which has no address bar or reload, and it drops the old account's data.
 *
 * Once a minute at most. Landing straight back here with the same answer means
 * signing in isn't the problem, and the screen's own error is more use than
 * being sent round again.
 */
export function signInAgain(): void {
  try {
    if (Date.now() - Number(sessionStorage.getItem(AT_KEY)) < 60_000) return;
    sessionStorage.setItem(AT_KEY, String(Date.now()));
  } catch { /* storage blocked: go anyway */ }
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload is the point
  window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
}
