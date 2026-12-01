"use client";

import { useEffect, useEffectEvent, useRef } from "react";

/**
 * UNSAVED TYPING SURVIVES LEAVING THE SCREEN (user 2026-12-01, screenshot 103839,
 * artifact "Keep My Typing", option A · 2: "select pannitu vera page kku ponalum
 * apdiye irukkanum"). A new Sample Entry with its Customer picked was simply gone
 * after a visit to another page: the tab reopens a SAVED record
 * (`useTabResume`), and a new entry has none.
 *
 * While an editor is open and dirty its form is mirrored to this browser. Coming
 * back to the same record (or the same new form) puts it back WITHOUT asking.
 *
 * THE COPY EXISTS ONLY WHILE THE EDITOR IS OPEN AND DIRTY, and only LEAVING THE
 * PAGE preserves it. Every way out that happens inside the mounted screen —
 * Save, Cancel, Escape, opening another record — drops it, by watching the
 * state rather than by asking each exit to call a `clear()` it could forget:
 *
 * - `open` or `storageKey` changes  → the copy under the OLD key is removed;
 * - `dirty` goes true → false       → removed (a save that kept the editor open).
 *
 * An unmount runs neither of those effect bodies, so the copy stays — and is
 * written one last time, so a page left within the debounce keeps its last key.
 *
 * `storageKey` names the screen AND the record (`sample-entry:new`,
 * `sample-entry:<id>`). `open` must be false for a read-only view.
 *
 * Kept in localStorage on this machine only, for at most a day, and forgotten
 * at the login screen (`clearKeptTyping`) so the next person never inherits it.
 * `lib/use-form-draft.ts` is the older, ASKING sibling (Restore · Discard).
 */

const PREFIX = "raagam.kept:";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

function read<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const kept = JSON.parse(raw) as { at: number; value: T };
    if (typeof kept.at !== "number" || Date.now() - kept.at > MAX_AGE_MS) {
      window.localStorage.removeItem(PREFIX + key);
      return null;
    }
    return kept.value;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), value }));
  } catch {
    // Storage full or disabled — the form still works, it just is not kept.
  }
}

function drop(key: string): void {
  try {
    window.localStorage.removeItem(PREFIX + key);
  } catch {
    // ignore
  }
}

/** Is there kept typing under this key? For a screen whose "new" door would
 *  otherwise pre-fill over it. */
export function hasKeptTyping(key: string): boolean {
  return typeof window !== "undefined" && read(key) != null;
}

/** Forget everything kept — the login screen, with the open tabs. */
export function clearKeptTyping(): void {
  if (typeof window === "undefined") return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) window.localStorage.removeItem(k);
  } catch {
    // ignore
  }
}

/**
 * The highest `<prefix><n>` row key inside a restored form, or -1. A screen
 * mints row keys from a counter (`n0`, `k12`) that restarts with the page, so
 * after a restore the counter must move past every key that came back, or the
 * next "+ Add" reuses one.
 */
export function maxRowKey(value: unknown, prefix: string): number {
  let max = -1;
  const re = new RegExp(`"${prefix}(\\d+)"`, "g");
  for (const m of JSON.stringify(value).matchAll(re)) max = Math.max(max, Number(m[1]));
  return max;
}

export function useKeptTyping<T>(opts: {
  /** Screen + record, or null while there is nothing to keep. */
  storageKey: string | null;
  /** An EDITABLE editor is on screen. */
  open: boolean;
  /** The screen's own unsaved-changes flag. */
  dirty: boolean;
  value: T;
  /** Put a kept form back. Must end by marking the screen dirty. */
  onRestore: (value: T) => void;
}): void {
  const { storageKey, open, dirty, value, onRestore } = opts;
  const active = open && storageKey ? storageKey : null;
  const restore = useEffectEvent(onRestore);

  // What an unmount writes. Kept outside render (a ref written during render
  // is refused by the React Compiler).
  const live = useRef<{ key: string | null; dirty: boolean; value: T | null }>({ key: null, dirty: false, value: null });
  useEffect(() => {
    live.current = { key: active, dirty, value };
  });

  // Opening: put the kept form back. Leaving this record inside the screen
  // (close, save-and-close, another record): drop its copy.
  const lastKey = useRef<string | null>(null);
  useEffect(() => {
    if (lastKey.current && lastKey.current !== active) drop(lastKey.current);
    lastKey.current = active;
    if (!active) return;
    const kept = read<T>(active);
    if (kept != null) restore(kept);
  }, [active]);

  // A save that leaves the editor open: no longer unsaved, so nothing to keep.
  const wasDirty = useRef(false);
  useEffect(() => {
    if (active && wasDirty.current && !dirty) drop(active);
    wasDirty.current = !!active && dirty;
  }, [active, dirty]);

  // Mirror while dirty.
  useEffect(() => {
    if (!active || !dirty) return;
    const id = window.setTimeout(() => write(active, value), 500);
    return () => window.clearTimeout(id);
  }, [active, dirty, value]);

  // Leaving the page: write the last state at once.
  useEffect(
    () => () => {
      const l = live.current;
      if (l.key && l.dirty) write(l.key, l.value);
    },
    [],
  );
}
