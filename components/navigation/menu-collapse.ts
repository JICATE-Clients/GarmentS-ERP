"use client";

import { useSyncExternalStore } from "react";

/**
 * THE MODULE MENU CAN BE FOLDED AWAY (Sarvam sidebar review, user 2026-10-29,
 * fix 4, https://claude.ai/artifact/EgufM8nybBmMcZ3LcvHV4H). The button beside
 * the module's name hides the 224px menu and leaves the icon rail; the rail's
 * own "Show menu" button brings it back. A per-operator preference, so it
 * lives in this browser's localStorage and survives a reload — never in the
 * database, and never per module (folding it on Purchase and finding it open
 * on Orders would read as the app forgetting).
 *
 * `useSyncExternalStore`, not `useState` + an effect: the menu and the rail
 * read the same value, and a second tab folding it updates this one through
 * the `storage` event. The server snapshot is "open", so the first paint
 * always matches what the server rendered.
 */
const KEY = "raagam:module-menu-collapsed";
const listeners = new Set<() => void>();
// Holds the choice when localStorage throws, so the button still does something.
let memory: boolean | null = null;

/**
 * A NARROW SCREEN FOLDS THE MENU BY ITSELF (user 2026-11-28: the client had to
 * set the browser to 90% to see a screen properly). Their laptops run Windows
 * at 125–150% scaling, so "100%" hands the page 1280–1536px, not the 1920 it is
 * built at — and the rail plus this 224px menu took ~310px of it, which is what
 * pushed every listing's last columns under its pinned row icons. Below this
 * width the menu starts folded; the operator's own fold / unfold still wins
 * ("1" / "0"), so someone who wants the menu on a laptop opens it once and it
 * stays open. No choice stored = follow the screen.
 */
const NARROW = "(max-width: 1499px)";

function narrow(): boolean {
  return window.matchMedia(NARROW).matches;
}

function read(): boolean {
  try {
    const v = window.localStorage.getItem(KEY);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch {
    // fall through to the screen's width
  }
  return narrow();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) cb();
  };
  window.addEventListener("storage", onStorage);
  // Dragging the window across the line, or onto a smaller monitor.
  const mq = window.matchMedia(NARROW);
  mq.addEventListener("change", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
    mq.removeEventListener("change", cb);
  };
}

export function setMenuCollapsed(collapsed: boolean) {
  try {
    // "0", not removal: an explicit "show the menu" must outlast a narrow screen.
    window.localStorage.setItem(KEY, collapsed ? "1" : "0");
  } catch {
    // Storage blocked: the fold still works for this page view.
    memory = collapsed;
  }
  listeners.forEach((l) => l());
}

export function useMenuCollapsed(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => memory ?? read(),
    () => false,
  );
}
