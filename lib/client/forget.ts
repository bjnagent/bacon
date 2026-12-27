"use client";

/**
 * Sign-out and account deletion: what this browser remembers about the person
 * (searches, unsaved notes, what they've been offered) goes with them, so the
 * next one to sign in here starts clean. The theme stays; it's the device's.
 */
export function forgetPerson(): void {
  try {
    for (const store of [localStorage, sessionStorage]) {
      for (const key of Object.keys(store)) {
        if (key.startsWith("bacon") && key !== "bacon-theme") store.removeItem(key);
      }
    }
  } catch { /* storage blocked: nothing was kept */ }
}
