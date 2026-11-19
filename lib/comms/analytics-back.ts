/**
 * Where Pulse ▸ Analytics' "← Back" goes (user 2026-11-19, artifact "Pulse
 * Analytics Back"): the Pulse screen the person was on before opening
 * Analytics — usually a chat — or the Pulse home when Analytics was opened
 * directly (a bookmark, a shared link, a new tab).
 *
 * NOT `router.back()`: each range / department change on Analytics is its own
 * history entry, so the browser's Back would walk the filters first, and on a
 * direct open it would leave Pulse altogether.
 *
 * sessionStorage, so it is per tab and survives a reload of Analytics. It can
 * be missing or throw (private window, blocked site data) — then Back is the
 * Pulse home, which is the direct-open answer anyway.
 */
const KEY = "pulse:before-analytics";
const ANALYTICS = "/comms/analytics";
const HOME = "/comms";

/** Called by the Pulse frame on every route; Analytics itself is never stored. */
export function rememberPulsePlace(pathname: string | null): void {
  if (!pathname || !pathname.startsWith(HOME) || pathname.startsWith(ANALYTICS)) return;
  try {
    sessionStorage.setItem(KEY, pathname);
  } catch {
    /* no storage: Back falls to the Pulse home */
  }
}

export function analyticsBackTarget(): string {
  try {
    const v = sessionStorage.getItem(KEY);
    // Only ever a Pulse path — never a value something else put there.
    if (v && (v === HOME || v.startsWith(`${HOME}/`)) && !v.startsWith(ANALYTICS)) return v;
  } catch {
    /* fall through */
  }
  return HOME;
}
