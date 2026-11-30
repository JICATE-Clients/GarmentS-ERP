"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import type { IncomingMessage } from "./list-patch";

/**
 * ONE REALTIME LISTENER FOR NEW MESSAGES PER TAB (2026-11-30, "Pulse speed").
 *
 * The app badge (components/pwa/app-badge.tsx, every page) and Pulse's chat
 * list (components/comms/comms-shell.tsx) each opened their own unfiltered
 * `comm_messages` INSERT subscription, so in a Pulse tab every message was
 * delivered — and checked against the table's SELECT policy by Realtime — twice.
 * Both now listen here: one channel, opened by the first listener and closed
 * with the last, each message handed to every listener in the tab.
 *
 * Per-conversation subscriptions (the open chat's INSERT / UPDATE, filtered to
 * one conversation) are a different stream and stay where they are.
 */

export type FeedStatus = "live" | "dropped";
type Listener = { onMessage: (row: IncomingMessage) => void; onStatus?: (s: FeedStatus) => void };

const listeners = new Set<Listener>();
let channel: RealtimeChannel | null = null;
let client: ReturnType<typeof createClient> | null = null;
let owner: string | null = null;
let status: FeedStatus | null = null;

function open(userId: string) {
  client = createClient();
  owner = userId;
  channel = client
    .channel(`comm-messages:${userId}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "comm_messages" }, (payload: { new?: IncomingMessage }) => {
      const row = payload.new ?? {};
      for (const l of listeners) l.onMessage(row);
    })
    .subscribe((s) => {
      const next: FeedStatus | null =
        s === "SUBSCRIBED" ? "live" : s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED" ? "dropped" : null;
      if (!next || next === status) return;
      status = next;
      for (const l of listeners) l.onStatus?.(next);
    });
}

function close() {
  if (channel && client) void client.removeChannel(channel);
  channel = null;
  client = null;
  owner = null;
  status = null;
}

/**
 * Listen for new messages this person may read. Returns the unsubscribe.
 * A different user id (a sign-out and sign-in in the same tab) reopens the
 * channel for the new person.
 */
export function listenForMessages(userId: string, listener: Listener): () => void {
  if (channel && owner !== userId) close();
  listeners.add(listener);
  if (!channel) open(userId);
  else if (status) listener.onStatus?.(status);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) close();
  };
}
