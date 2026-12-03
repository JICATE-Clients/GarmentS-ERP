"use client";

/**
 * PULSE DRAFTS (user 2026-11-21, artifact "Pulse – Message drafts", option C).
 *
 * A message typed and not sent stays in its box — after switching to another
 * app, closing the browser or turning the phone off — and the chat list marks
 * the chat "Draft", as WhatsApp does.
 *
 * Two copies, one rule:
 *   1. THE DEVICE (localStorage) is written on every keystroke. It is what the
 *      box reads, so a draft survives with no internet and no server round trip.
 *   2. THE SERVER (comm_drafts, 0875) is written a moment later and on leaving
 *      the page, so the draft follows the person to their other devices.
 *      `startDraftSync` pulls the server's copy into the device on opening Pulse.
 * Newest `at` wins in both directions. An empty text is a TOMBSTONE ("cleared /
 * sent at `at`") and is kept, so an older copy on a second device cannot bring
 * a sent message back as a draft.
 *
 * Drafts are stored PER SIGNED-IN PERSON (the key carries the user id), so on
 * a shared machine the next person never sees them, and signing out removes
 * them from the device (`clearDeviceDrafts`) — the server copy returns at the
 * next sign-in. Only text travels; attached files are not kept.
 */

import { useMemo, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/client";

export type DraftEntry = {
  /** The box's text as it will be sent (markers, @Name labels). "" = cleared. */
  t: string;
  /** The box's remembered "@Name" / "[PO …]" → token pairs. */
  p: [string, string][];
  /** When it was typed, ms since epoch. */
  at: number;
  /** 1 = the server has this copy. */
  s: 0 | 1;
};

type Book = Record<string, DraftEntry>;

const PREFIX = "pulse.drafts.";
/** Raised on sign-out: the outbox (lib/comms/outbox.ts) drops what it holds in memory. */
export const SIGNED_OUT_EVENT = "pulse-signed-out";
const PUSH_DELAY = 1200;
const TOMBSTONE_DAYS = 30;

/** "<conversation>" for a chat's box, "<conversation>:<parent>" for a thread's reply box. */
export function draftScope(conversationId: string, parentId?: string | null): string {
  return parentId ? `${conversationId}:${parentId}` : conversationId;
}

function keyOf(owner: string) {
  return `${PREFIX}${owner}`;
}

function load(owner: string): Book {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(keyOf(owner)) ?? "{}");
    return v && typeof v === "object" ? (v as Book) : {};
  } catch {
    return {};
  }
}

function save(owner: string, book: Book) {
  try {
    const cut = Date.now() - TOMBSTONE_DAYS * 864e5;
    for (const [k, e] of Object.entries(book)) if (!e.t && e.s && e.at < cut) delete book[k];
    localStorage.setItem(keyOf(owner), JSON.stringify(book));
  } catch {
    // Storage full or blocked (private mode): the server copy still holds it.
  }
}

// ---- change notification (the chat list re-reads on every change) ----------

const listeners = new Set<() => void>();
let owner: string | null = null;
let version = 0;
function emit() {
  version++;
  for (const l of listeners) l();
}

// ---- the device copy --------------------------------------------------------

export function readDraft(me: string, scope: string): DraftEntry | null {
  if (typeof window === "undefined") return null;
  const e = load(me)[scope];
  return e && e.t ? e : null;
}

/** Called as the person types; "" clears (sent, or the box emptied). */
export function writeDraft(me: string, scope: string, text: string, picked: [string, string][] = []) {
  if (typeof window === "undefined") return;
  const book = load(me);
  const cur = book[scope];
  const t = text.trim() ? text : "";
  if (!cur && !t) return;
  if (cur && cur.t === t && JSON.stringify(cur.p) === JSON.stringify(picked)) return;
  book[scope] = { t, p: t ? picked : [], at: Date.now(), s: 0 };
  save(me, book);
  emit();
  schedulePush(me);
}

// ---- the server copy --------------------------------------------------------

let timer: ReturnType<typeof setTimeout> | null = null;
let pushing = false;

function schedulePush(me: string) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void pushDrafts(me), PUSH_DELAY);
}

/** Send every unsynced draft to the server. Safe to call often. */
export async function pushDrafts(me: string): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (pushing || typeof window === "undefined" || !navigator.onLine) return;
  const pending = Object.entries(load(me)).filter(([, e]) => !e.s);
  if (pending.length === 0) return;
  pushing = true;
  try {
    const supabase = createClient();
    for (const [scope, e] of pending) {
      const [conv, parent] = scope.split(":");
      const { error } = await supabase.rpc("comm_save_draft", {
        p_conv: conv,
        p_parent: parent ?? null,
        p_body: e.t,
        p_picked: e.p,
        p_at: new Date(e.at).toISOString(),
      });
      if (error) continue; // stays unsynced; the next push retries
      const book = load(me);
      // Only mark it synced if nothing newer was typed meanwhile.
      if (book[scope] && book[scope].at === e.at) {
        book[scope].s = 1;
        save(me, book);
      }
    }
  } finally {
    pushing = false;
  }
}

/** Fold the server's drafts into the device (newest wins), then send what the device has newer. */
async function pullDrafts(me: string): Promise<void> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("comm_my_drafts");
  if (error || !Array.isArray(data)) return;
  const book = load(me);
  let changed = false;
  for (const r of data as { conversation_id: string; parent_id: string | null; body: string; picked: unknown; updated_at: string }[]) {
    const scope = draftScope(r.conversation_id, r.parent_id);
    const at = Date.parse(r.updated_at);
    const cur = book[scope];
    if (cur && cur.at >= at) continue;
    const p = Array.isArray(r.picked) ? (r.picked.filter((x) => Array.isArray(x) && x.length === 2) as [string, string][]) : [];
    book[scope] = { t: r.body ?? "", p, at, s: 1 };
    changed = true;
  }
  if (changed) {
    save(me, book);
    emit();
    window.dispatchEvent(new CustomEvent("pulse-drafts-pulled"));
  }
  await pushDrafts(me);
}

/**
 * Pulse's shell calls this once per signed-in person: it names whose drafts the
 * chat list shows, pulls the server's copy, and sends anything left unsynced
 * when the page is hidden or comes back online. Returns the cleanup.
 */
export function startDraftSync(me: string): () => void {
  owner = me;
  emit();
  void pullDrafts(me);
  const flush = () => void pushDrafts(me);
  const onVis = () => {
    if (document.visibilityState === "hidden") flush();
    else void pullDrafts(me);
  };
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("pagehide", flush);
  window.addEventListener("online", flush);
  return () => {
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("pagehide", flush);
    window.removeEventListener("online", flush);
  };
}

/** Sign-out: no draft or unsent message of this person is left on a shared device. */
export function clearDeviceDrafts() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX) || k?.startsWith("pulse.outbox.")) localStorage.removeItem(k);
    }
  } catch {
    // Nothing to clear.
  }
  window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  owner = null;
  emit();
}

// ---- the chat list's view ---------------------------------------------------

export function subscribeDrafts(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function draftsVersion() {
  return version;
}

/** Conversation id → its draft text (the chat's own box; thread drafts are not listed). */
export function chatDrafts(): Map<string, string> {
  const out = new Map<string, string>();
  if (!owner || typeof window === "undefined") return out;
  for (const [scope, e] of Object.entries(load(owner))) {
    if (e.t && !scope.includes(":")) out.set(scope, e.t);
  }
  return out;
}

/** The chat list's hook: conversation id → draft text, re-read on every change. */
export function useChatDrafts(): Map<string, string> {
  const v = useSyncExternalStore(subscribeDrafts, draftsVersion, () => 0);
  // `v` is the change signal: chatDrafts() re-reads the device copy.
  return useMemo(() => (v === 0 ? new Map<string, string>() : chatDrafts()), [v]);
}
