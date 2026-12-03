"use client";

/**
 * PULSE OUTBOX — every message typed here that the server has not confirmed yet
 * (user 2026-12-03, artifact "Pulse — message sent or pending": "users should be
 * able to clearly see whether their messages are sent or still pending").
 *
 * It used to be the open chat's own state, which failed in two ways: with no
 * internet the server call THROWS, so the message read "Sending…" for ever; and
 * leaving the chat dropped a failed message without a word. So it lives here:
 *
 * - waiting: no connection. Goes by itself when the internet is back.
 * - sending: with the server now.
 * - failed:  the server refused it, or could not be reached. Try again / Discard.
 * - sent:    stored; kept a moment until the chat has re-read it.
 *
 * `client_id` is minted once and every retry resends it, so a send that arrived
 * before the connection dropped comes back as the same row, never a second one.
 * Each message is its own localStorage key (per signed-in person), so a reload
 * keeps it and two tabs never overwrite each other. Signing out removes them
 * from the device, as it does drafts (lib/comms/drafts.ts).
 */

import { useMemo, useSyncExternalStore } from "react";
import { sendMessage } from "@/lib/comms/actions";
import { SIGNED_OUT_EVENT } from "@/lib/comms/drafts";
import type { AttachmentInput } from "@/lib/comms/types";

export type OutboxStatus = "waiting" | "sending" | "failed" | "sent";

export type OutboxMessage = {
  client_id: string;
  conversation_id: string;
  body: string | null;
  attachments: AttachmentInput[];
  /** 0876: the message this reply quotes (swipe to reply). */
  quote: { id: string; author_id: string | null; author_name: string | null } | null;
  status: OutboxStatus;
  error?: string;
  server_id?: string;
  /** When it was typed, ms since epoch. */
  at: number;
  /** Attempts that reached no server while the browser said it was online. */
  tries: number;
};

const PREFIX = "pulse.outbox.";
/** Past this a message no longer goes by itself: yesterday's "on my way" is not news. */
const MAX_WAIT = 24 * 3600_000;
const SEND_TIMEOUT = 30_000;
const RETRY_EVERY = 15_000;
const MAX_TRIES = 4;

const EMPTY: OutboxMessage[] = [];
let owner: string | null = null;
let items: OutboxMessage[] = EMPTY;
/** Written to this device, so another tab removing the key means "dealt with there". */
const stored = new Set<string>();
const inFlight = new Set<string>();
const listeners = new Set<() => void>();
let flushing = false;
let timer: ReturnType<typeof setTimeout> | null = null;

const keyOf = (me: string, clientId: string) => `${PREFIX}${me}.${clientId}`;

function set(next: OutboxMessage[]) {
  items = next;
  for (const l of listeners) l();
}

function persist(m: OutboxMessage) {
  if (!owner) return;
  try {
    localStorage.setItem(keyOf(owner, m.client_id), JSON.stringify(m));
    stored.add(m.client_id);
  } catch {
    // Storage full or blocked: the message still goes while this tab is open.
  }
}

function forget(clientId: string) {
  stored.delete(clientId);
  if (!owner) return;
  try {
    localStorage.removeItem(keyOf(owner, clientId));
  } catch {
    // Nothing stored.
  }
}

function patch(clientId: string, change: Partial<OutboxMessage>) {
  const cur = items.find((m) => m.client_id === clientId);
  if (!cur) return; // discarded, or signed out, meanwhile
  const next = { ...cur, ...change };
  if (next.status === "sent") forget(clientId);
  else persist(next);
  set(items.map((m) => (m.client_id === clientId ? next : m)));
}

function load(me: string): OutboxMessage[] {
  const out: OutboxMessage[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(`${PREFIX}${me}.`)) continue;
      const m = JSON.parse(localStorage.getItem(k) ?? "null") as OutboxMessage | null;
      if (!m?.client_id || !m.conversation_id) continue;
      stored.add(m.client_id);
      if (m.status === "failed") out.push(m);
      else if (Date.now() - m.at > MAX_WAIT) out.push({ ...m, status: "failed", error: "It waited more than a day." });
      else out.push({ ...m, status: "waiting", tries: 0 });
    }
  } catch {
    // Unreadable storage: start empty.
  }
  return out.sort((a, b) => a.at - b.at);
}

async function deliver(clientId: string): Promise<void> {
  const m = items.find((x) => x.client_id === clientId);
  if (!m || m.status === "sent" || inFlight.has(clientId)) return;
  if (!navigator.onLine) return patch(clientId, { status: "waiting", error: undefined });
  inFlight.add(clientId);
  patch(clientId, { status: "sending", error: undefined });
  let limit: ReturnType<typeof setTimeout> | undefined;
  try {
    const r = await Promise.race([
      sendMessage({
        conversation_id: m.conversation_id,
        client_id: m.client_id,
        body: m.body,
        attachments: m.attachments,
        quote_of_id: m.quote?.id ?? null,
      }),
      new Promise<never>((_, reject) => {
        limit = setTimeout(() => reject(new Error("timeout")), SEND_TIMEOUT);
      }),
    ]);
    if (r.ok) {
      patch(clientId, { status: "sent", server_id: r.id });
      setTimeout(() => set(items.filter((x) => x.client_id !== clientId)), 60_000);
    } else {
      patch(clientId, { status: "failed", error: r.error });
    }
  } catch {
    // No answer at all: the connection, not the message.
    const tries = m.tries + (navigator.onLine ? 1 : 0);
    if (tries >= MAX_TRIES) patch(clientId, { status: "failed", tries, error: "The server could not be reached." });
    else patch(clientId, { status: "waiting", tries });
  } finally {
    clearTimeout(limit);
    inFlight.delete(clientId);
    retryLater();
  }
}

function retryLater() {
  // Offline needs no clock: the `online` event is the signal.
  if (timer || !navigator.onLine || !items.some((m) => m.status === "waiting")) return;
  timer = setTimeout(() => {
    timer = null;
    void flush();
  }, RETRY_EVERY);
}

/** Send what is waiting, one at a time, in the order it was typed. */
async function flush(): Promise<void> {
  if (flushing || !owner || !navigator.onLine) return;
  flushing = true;
  try {
    // Looked up afresh each time: a message typed meanwhile joins the end of the line.
    for (;;) {
      const m = items.find((x) => x.status === "waiting");
      if (!m) break;
      if (stored.has(m.client_id)) {
        let gone = false;
        try {
          gone = localStorage.getItem(keyOf(owner, m.client_id)) === null;
        } catch {
          // Cannot tell: send it (the same client_id never doubles a message).
        }
        if (gone) {
          stored.delete(m.client_id);
          set(items.filter((x) => x.client_id !== m.client_id));
          continue;
        }
      }
      await deliver(m.client_id);
      if (items.find((x) => x.client_id === m.client_id)?.status === "waiting") break; // still no connection
    }
  } finally {
    flushing = false;
    retryLater();
  }
}

let listening = false;

/**
 * Pulse's shell calls this with the signed-in person. The listeners stay for the
 * life of the tab on purpose: a waiting message must also go while the person is
 * in another module.
 */
export function startOutbox(me: string) {
  if (!listening) {
    listening = true;
    window.addEventListener("online", () => void flush());
    window.addEventListener(SIGNED_OUT_EVENT, () => {
      owner = null;
      stored.clear();
      set(EMPTY);
    });
  }
  if (owner !== me) {
    owner = me;
    stored.clear();
    set(load(me));
  }
  void flush();
}

export function queueMessage(me: string, m: Pick<OutboxMessage, "conversation_id" | "body" | "attachments" | "quote">) {
  if (owner !== me) startOutbox(me);
  // An older message of this chat has not gone yet: this one waits its turn, so the
  // group reads them in the order they were typed.
  const behind = items.some((x) => x.conversation_id === m.conversation_id && (x.status === "waiting" || (flushing && x.status === "sending")));
  const next: OutboxMessage = { ...m, client_id: crypto.randomUUID(), status: behind ? "waiting" : "sending", at: Date.now(), tries: 0 };
  persist(next);
  set([...items, next]);
  void (behind ? flush() : deliver(next.client_id));
}

/** A message not confirmed yet carries a file stored under this key start. */
export function outboxHasFile(keyStart: string): boolean {
  return items.some((m) => m.attachments.some((a) => a.storage_path.startsWith(keyStart)));
}

export function retryMessage(clientId: string) {
  patch(clientId, { tries: 0 });
  void deliver(clientId);
}

export function discardMessage(clientId: string) {
  forget(clientId);
  set(items.filter((m) => m.client_id !== clientId));
}

// ---- hooks --------------------------------------------------------------------

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** One chat's unconfirmed messages, oldest first. */
export function useOutbox(conversationId: string): OutboxMessage[] {
  const all = useSyncExternalStore(subscribe, () => items, () => EMPTY);
  return useMemo(() => all.filter((m) => m.conversation_id === conversationId), [all, conversationId]);
}

/** Conversation id → the state most worth saying, for the chat list. */
export function useUnsentChats(): Map<string, Exclude<OutboxStatus, "sent">> {
  const all = useSyncExternalStore(subscribe, () => items, () => EMPTY);
  return useMemo(() => {
    const out = new Map<string, Exclude<OutboxStatus, "sent">>();
    for (const want of ["sending", "waiting", "failed"] as const) {
      for (const m of all) if (m.status === want) out.set(m.conversation_id, want);
    }
    return out;
  }, [all]);
}

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}
