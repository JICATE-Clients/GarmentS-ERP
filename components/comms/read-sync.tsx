"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * READ ON ONE DEVICE, READ ON EVERY DEVICE (user 2026-11-18, artifact "Pulse
 * Read Sync", option A + C). 0871's trigger upserts the person's own
 * `comm_read_sync` row whenever any of their chat read markers moves; every
 * device of theirs hears it here.
 *
 *   - Pulse refreshes its list and badges: this fires `comms:read-sync`, which
 *     `comms-shell.tsx` folds into the refresh it already debounces.
 *   - The phone's tray (option C): push notifications for that chat no newer
 *     than the read marker are closed. Mark as unread moves the marker BACK to
 *     just before the newest message, so its alert stays. Only works while a
 *     tab of the app is open on the device; a browser will not let a push
 *     clear the tray on its own.
 *
 * The bell needs nothing here: 0871 marks the alert rows read, and the bell
 * already listens for UPDATE on `notifications`.
 *
 * Mounted ONCE in the app layout, like PresenceProvider, so the tray clears
 * whichever ERP screen the device is on.
 */
export const READ_SYNC_EVENT = "comms:read-sync";

type SyncRow = { conversation_id: string | null; last_read_at: string | null };

async function closeTrayFor(conversationId: string, lastReadAt: string | null) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    const url = `/comms/c/${conversationId}`;
    const until = lastReadAt ? Date.parse(lastReadAt) : NaN;
    for (const n of await reg.getNotifications()) {
      if ((n.data as { url?: string } | undefined)?.url !== url) continue;
      const ts = (n as Notification & { timestamp?: number }).timestamp;
      // Close when the marker covers it; with no marker time, close anyway.
      if (Number.isNaN(until) || !ts || ts <= until + 5_000) n.close();
    }
  } catch {
    // No service worker / notifications API on this device: nothing to clear.
  }
}

export function CommsReadSync({ userId }: { userId: string }) {
  useEffect(() => {
    const supabase = createClient();
    const onRow = (payload: { new: unknown }) => {
      const row = payload.new as SyncRow | null;
      if (!row) return;
      window.dispatchEvent(new CustomEvent(READ_SYNC_EVENT, { detail: row }));
      if (row.conversation_id) void closeTrayFor(row.conversation_id, row.last_read_at);
    };
    const filter = `user_id=eq.${userId}`;
    const channel = supabase
      .channel(`comms-read-sync:${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "comm_read_sync", filter }, onRow)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "comm_read_sync", filter }, onRow)
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId]);

  return null;
}
