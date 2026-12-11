// Liga is unlocked per browser: seven taps on the build number in Einstellungen set this key, "Liga ausblenden"
// removes it. The two inline scripts that must run before the page shows (layouts/Base.astro for the tab,
// pages/liga/trefferquote.astro for its guard) can't import this and spell the key out: keep them in step.
export const PREMIUM_KEY = "ti-premium";

/** Whether Liga is unlocked in this browser (false where storage is blocked). */
export function isUnlocked(): boolean {
  try { return localStorage.getItem(PREMIUM_KEY) === "1"; } catch { return false; }
}

/** Unlocks Liga; false where storage is blocked. */
export function unlock(): boolean {
  try { localStorage.setItem(PREMIUM_KEY, "1"); return true; } catch { return false; }
}

export function lock(): void {
  try { localStorage.removeItem(PREMIUM_KEY); } catch {}
}
