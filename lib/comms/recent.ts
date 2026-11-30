/**
 * PULSE'S "RECENT" LISTS — THIS DEVICE ONLY (user 2026-11-28, artifact "Pulse
 * DMs and Search", option A: Slack's Search tab with Recent searches and
 * Recently visited under the box).
 *
 * Browser storage, never the database: both lists are a convenience for the
 * person at this screen, and losing them (a private window, cleared site data)
 * costs nothing but the shortcut. Keyed by the login, so a shared shop-floor
 * machine never offers one operator's searches or chats to the next — the same
 * concern AGENTS.md "Browser autofill" records for typed values.
 *
 * Read through `useRecent*` (useSyncExternalStore): the server snapshot is
 * empty, so the first paint matches the server and the lists fill in after.
 */
import { useSyncExternalStore } from "react";
import type { ConversationKind } from "./types";

export type RecentPlace = {
  id: string;
  title: string;
  kind: ConversationKind;
  private: boolean;
  /** Direct chats: the other person (their face and online dot). */
  otherUserId: string | null;
};

const MAX_SEARCHES = 8;
const MAX_PLACES = 10;
const CHANGED = "pulse-recent-changed";
const NONE: never[] = [];

const searchKey = (userId: string) => `pulse:recent-searches:${userId}`;
const placeKey = (userId: string) => `pulse:recent-places:${userId}`;

function readRaw(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "[]";
  } catch {
    return "[]";
  }
}

function write(key: string, value: unknown[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage refused (private window, quota): the list simply stays as it was.
  }
  window.dispatchEvent(new Event(CHANGED));
}

/**
 * One parse per distinct stored string, so a snapshot keeps its identity —
 * useSyncExternalStore re-renders forever if getSnapshot returns a new array
 * for unchanged storage.
 */
function memoParse<T>(valid: (x: unknown) => x is T): (raw: string) => T[] {
  let lastRaw: string | null = null;
  let last: T[] = [];
  return (raw) => {
    if (raw === lastRaw) return last;
    let out: T[] = [];
    try {
      const v: unknown = JSON.parse(raw);
      if (Array.isArray(v)) out = v.filter(valid);
    } catch {
      out = [];
    }
    lastRaw = raw;
    last = out;
    return out;
  };
}
const parseSearches = memoParse((x): x is string => typeof x === "string");
const parsePlaces = memoParse(
  (x): x is RecentPlace => !!x && typeof x === "object" && typeof (x as RecentPlace).id === "string" && typeof (x as RecentPlace).title === "string",
);

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange); // another tab
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useRecentSearches(userId: string): string[] {
  return useSyncExternalStore(
    subscribe,
    () => parseSearches(readRaw(searchKey(userId))),
    () => NONE,
  );
}

export function useRecentPlaces(userId: string): RecentPlace[] {
  return useSyncExternalStore(
    subscribe,
    () => parsePlaces(readRaw(placeKey(userId))),
    () => NONE,
  );
}

export function rememberSearch(userId: string, q: string): void {
  const term = q.trim();
  if (!term) return;
  const prev = parseSearches(readRaw(searchKey(userId)));
  write(searchKey(userId), [term, ...prev.filter((s) => s.toLowerCase() !== term.toLowerCase())].slice(0, MAX_SEARCHES));
}

export function forgetSearches(userId: string): void {
  write(searchKey(userId), []);
}

export function rememberPlace(userId: string, place: RecentPlace): void {
  const prev = parsePlaces(readRaw(placeKey(userId)));
  if (prev[0]?.id === place.id && prev[0]?.title === place.title) return; // already on top
  write(placeKey(userId), [place, ...prev.filter((p) => p.id !== place.id)].slice(0, MAX_PLACES));
}
