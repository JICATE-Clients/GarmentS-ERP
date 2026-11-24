/**
 * "The chat list may be out of date" — said by any Pulse screen, answered by
 * CommsShell, which re-reads the list ALONE (`loadMyChats`) instead of the
 * whole route (2026-11-24, artifact "Make Pulse fast", change 1).
 *
 * Use it where only the list's rows changed — a chat was read, a message
 * arrived. A structural change (join, leave, archive, rename, clear) still
 * calls `router.refresh()`, because the open page changes too.
 */
export const LIST_REFRESH_EVENT = "pulse:list-refresh";

export function refreshChatList(): void {
  window.dispatchEvent(new Event(LIST_REFRESH_EVENT));
}
