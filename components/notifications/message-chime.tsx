"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useAppUser } from "@/lib/auth/permission-context";
import { createClient } from "@/lib/supabase/client";
import { listenForMessages } from "@/lib/comms/message-feed";
import { mentionsUser, type IncomingMessage } from "@/lib/comms/list-patch";
import { playForAlert } from "@/lib/notifications/sound";

/**
 * A TONE FOR EVERY PULSE MESSAGE, NOT ONLY THE FIRST (user 2026-12-02: "oru sila
 * msg than notification sound varuthu" — only some messages rang).
 *
 * The in-app tone rode on the `notifications` row (`AlertPopup`), and Pulse writes
 * one row per chat until it is read — so the 2nd, 3rd … message of an unread chat
 * made no row and no sound. This listens to the messages THEMSELVES, on the tab's
 * one shared message feed (lib/comms/message-feed.ts, already open for the app
 * badge), and rings for each. `AlertPopup` leaves the tone of a `comms.*` alert to
 * this, so the first message does not ring twice.
 *
 * WHO RINGS is the server's rule (lib/comms/notify.ts), read off the person's own
 * chat settings: an @mention always; a direct message or group unless muted; a
 * channel only on "All new posts". Never your own message, never a system note,
 * never the chat you are looking at. `playForAlert` adds the rest: only a tab in
 * front, one tab, and the person's sound settings.
 */
type Pref = { kind: string; muted: boolean; level: string | null };

export function MessageChime() {
  const { id: me } = useAppUser();
  const pathname = usePathname();
  const path = useRef(pathname);
  useEffect(() => {
    path.current = pathname;
  }, [pathname]);

  useEffect(() => {
    let dead = false;
    let prefs = new Map<string, Pref>();
    let loading: Promise<void> | null = null;
    const sb = createClient();

    const load = () =>
      (loading ??= (async () => {
        try {
          const { data: mem, error } = await sb
            .from("comm_members")
            .select("conversation_id, muted, notify_level")
            .eq("user_id", me)
            .is("removed_at", null);
          if (error || dead) return;
          const rows = (mem ?? []) as { conversation_id: string; muted: boolean; notify_level: string | null }[];
          const { data: convs } = await sb
            .from("comm_conversations")
            .select("id, kind")
            .in("id", rows.map((r) => r.conversation_id));
          const kindOf = new Map(((convs ?? []) as { id: string; kind: string }[]).map((c) => [c.id, c.kind]));
          const next = new Map<string, Pref>();
          for (const r of rows) {
            next.set(r.conversation_id, { kind: kindOf.get(r.conversation_id) ?? "direct", muted: r.muted, level: r.notify_level });
          }
          if (!dead) prefs = next;
        } catch {
          /* offline — keep what we had; the next message retries */
        } finally {
          loading = null;
        }
      })());

    const rings = (p: Pref | undefined, row: IncomingMessage): boolean => {
      if (mentionsUser(row, me)) return true; // being named is the point, even in a muted chat
      if (!p) return false;
      if (p.kind === "channel") return p.level === "all";
      return !p.muted && p.level !== "none";
    };

    void load();
    const refresh = setInterval(() => void load(), 120_000);
    const stop = listenForMessages(me, {
      onMessage: async (row) => {
        const conv = typeof row.conversation_id === "string" ? row.conversation_id : null;
        const id = typeof row.id === "string" ? row.id : null;
        if (!conv || !id || row.author_id === me || row.kind !== "message" || row.deleted_at) return;
        if (path.current === `/comms/c/${conv}`) return; // already on screen
        // A chat this tab has not seen yet (someone just started it) — ask once.
        if (!prefs.has(conv)) await load();
        if (!dead && rings(prefs.get(conv), row)) playForAlert(`msg:${id}`);
      },
    });
    return () => {
      dead = true;
      clearInterval(refresh);
      stop();
    };
  }, [me]);

  return null;
}
