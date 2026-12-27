"use client";

/**
 * Sign-out and account deletion: what this browser remembers about the person
 * (searches, what they've been offered) goes with them, so the next person to
 * sign in here starts clean. The theme stays; it belongs to the device.
 */
export function forgetPerson(): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("bacon") && key !== "bacon-theme") localStorage.removeItem(key);
    }
  } catch { /* storage blocked: nothing was kept */ }
}
