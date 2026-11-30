"use client";

/**
 * THE MODULE MENU, OVER AN OPEN EDITOR (user 2026-11-30, artifact "Menu Beside
 * Editor", option A).
 *
 * A record editor stands the sidebar down to get the full width (client
 * 2026-08-10, `useEditorOpen`). Once "Keep My Place" started reopening the record
 * you left, clicking Orders or Sample landed straight in an editor, and the
 * module menu was nowhere to be found ("order and sample module layum menu list
 * visible aagala"). The editor's section rail now carries a "Menu" button that
 * PEEKS the sidebar over the editor; picking a screen, clicking outside it, or
 * Escape puts it away. The editor keeps its width the whole time.
 *
 * A module store, like `lib/editor-presence.ts`: the button lives in
 * `MasterFullScreen` and the reader in the app shell's `Sidebar`, a server
 * boundary apart.
 */

import { useSyncExternalStore } from "react";

let peek = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (peek === next) return;
  peek = next;
  for (const l of listeners) l();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export function openMenuPeek(): void {
  set(true);
}

export function closeMenuPeek(): void {
  set(false);
}

export function useMenuPeek(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => peek,
    () => false,
  );
}
