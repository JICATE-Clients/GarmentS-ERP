"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { useAppUser } from "@/lib/auth/permission-context";
import type { Notification } from "./types";

const LIMIT = 30;

/**
 * Live notifications for the signed-in user. Fetches the latest rows, then keeps
 * them in sync via a Supabase Realtime subscription (INSERT prepends, UPDATE
 * syncs read state). A refetch on tab refocus heals any missed Realtime events.
 * Only valid inside the (app) segment (needs PermissionProvider / useAppUser).
 *
 * ONE STORE PER TAB, NOT ONE PER CALLER (2026-11-30, "Pulse speed"). Every
 * caller used to open its own channel and run its own load — and a page has
 * three callers: the tab strip's bell, the phone Topbar's bell (mounted but
 * CSS-hidden on a desktop) and the Resolve Hub pop-up. Measured on a live tab:
 * 9 Realtime subscriptions on `notifications` (3 per caller: INSERT, UPDATE,
 * and an unfiltered DELETE) and the list + count fetched three times on every
 * load and every refocus. Now the first caller starts ONE channel and ONE load,
 * every caller reads the same state, and the last one to unmount stops it.
 *
 * This also retires the 2026-10-01 rule "one channel per caller, not per
 * user" — that existed because a second bell added `.on()` to a channel name
 * already subscribed; with a single owner of the channel there is no second
 * `.on()` to add.
 */

type InsertedRow = Notification & { event_key?: string | null };
type State = { items: Notification[]; unread: number | null; loading: boolean };

/**
 * THE BADGE IS A COUNT, NOT THE LIST'S LENGTH (0746). It used to be the unread
 * rows among the latest 30, so the 31st unread alert — the approval from last
 * week under a busy chat — never moved the badge. Now it is a `count` query of
 * every unread row, kept current by Realtime. Null until the first answer; the
 * list-derived figure stands in for it meanwhile.
 */
const EMPTY: State = { items: [], unread: null, loading: true };

let state: State = EMPTY;
const watchers = new Set<() => void>();
const inserters = new Set<(n: InsertedRow) => void>();
let owner: string | null = null;
let holders = 0;
let client: ReturnType<typeof createClient> | null = null;
let channel: RealtimeChannel | null = null;
let stopListeners: (() => void) | null = null;

function update(next: (s: State) => Partial<State>) {
  state = { ...state, ...next(state) };
  for (const w of watchers) w();
}

/**
 * A NETWORK DROP IS NOT AN ERROR SCREEN (2026-09-29, screenshot 123220:
 * "TypeError: Failed to fetch" in the dev overlay). This runs on every tab
 * refocus, which is exactly the moment a laptop wakes from sleep before its
 * Wi-Fi is back — and supabase-js THROWS on a fetch that never reached the
 * server (its session refresh runs first) rather than returning `{ error }`.
 *
 * On any failure the list keeps what it last showed: a failed query is an
 * error, not an empty list (AGENTS.md), so blanking the bell would tell the
 * operator they have no notifications. The `online` listener retries the
 * moment the connection returns.
 */
async function load() {
  const sb = client;
  if (!sb) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  try {
    const [list, count] = await Promise.all([
      sb.from("notifications").select("*").order("created_at", { ascending: false }).limit(LIMIT),
      sb.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
    ]);
    if (sb !== client) return; // stopped (or another person signed in) meanwhile
    update(() => ({
      ...(!list.error ? { items: (list.data ?? []) as Notification[] } : {}),
      ...(!count.error && count.count != null ? { unread: count.count } : {}),
    }));
  } catch {
    // Offline / DNS / connection reset — keep the current list.
  } finally {
    if (sb === client) update(() => ({ loading: false }));
  }
}

/** Re-count only — after a read state changed somewhere else (another tab, another device). */
async function recount() {
  const sb = client;
  if (!sb) return;
  try {
    const { count, error } = await sb.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
    if (sb === client && !error && count != null) update(() => ({ unread: count }));
  } catch {
    /* offline — the next load reconciles */
  }
}

function start(userId: string) {
  owner = userId;
  client = createClient();
  state = EMPTY;
  void load();
  channel = client
    .channel(`notif:${userId}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, (payload) => {
      const row = payload.new as Notification;
      update((s) => ({
        items: [row, ...s.items].slice(0, LIMIT),
        unread: !row.read_at && s.unread !== null ? s.unread + 1 : s.unread,
      }));
      for (const f of inserters) f(row as InsertedRow);
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, (payload) => {
      const updated = payload.new as Notification;
      update((s) => ({ items: s.items.map((n) => (n.id === updated.id ? updated : n)) }));
      void recount();
    })
    /*
     * AN ANNOUNCEMENT TAKEN BACK LEAVES THE OPEN BELL TOO (0676,
     * Administration ▸ System ▸ Notifications ▸ Log ▸ Take back). Realtime
     * cannot filter a DELETE by column and sends only the primary key under
     * RLS, so this listens unfiltered and drops the id if it is one of ours —
     * any other id is simply not in the list.
     */
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "notifications" }, (payload) => {
      const gone = (payload.old as { id?: string } | null)?.id;
      if (gone) {
        update((s) => ({ items: s.items.filter((n) => n.id !== gone) }));
        void recount();
      }
    })
    .subscribe();

  /*
   * WAIT A MOMENT BEFORE THE REFOCUS REFETCH (2026-09-29, screenshot 140943).
   * Coming back to the tab after a while, the one-hour access token has usually
   * expired, so this query first makes supabase-js refresh it — and on a laptop
   * just woken from sleep the network is not back yet. auth-js logs that failure
   * itself (`console.error` before rethrowing), which no try/catch of ours can
   * reach. So nothing is asked during the first seconds after waking. Back
   * online after a drop waits for the SAME settle (2026-09-30, screenshot
   * 140434): `online` fires when the interface comes up, before DNS and the
   * route to Supabase work. One shared timer, so a wake that fires both loads once.
   */
  let refocusTimer: ReturnType<typeof setTimeout> | undefined;
  const settleThenLoad = () => {
    clearTimeout(refocusTimer);
    refocusTimer = setTimeout(() => {
      if (document.visibilityState === "visible") void load();
    }, 3000);
  };
  const onVisible = () => {
    if (document.visibilityState !== "visible") {
      clearTimeout(refocusTimer);
      return;
    }
    settleThenLoad();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", settleThenLoad);
  stopListeners = () => {
    clearTimeout(refocusTimer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("online", settleThenLoad);
  };
}

function stop() {
  stopListeners?.();
  stopListeners = null;
  if (channel && client) void client.removeChannel(channel);
  channel = null;
  client = null;
  owner = null;
  state = EMPTY;
}

/** One holder more; the first starts the store, the last stops it. */
function hold(userId: string): () => void {
  if (owner !== null && owner !== userId) {
    // A different person in the same tab: start again for them.
    stop();
    holders = 0;
  }
  holders += 1;
  if (owner === null) start(userId);
  return () => {
    holders = Math.max(0, holders - 1);
    if (holders === 0) stop();
  };
}

function subscribe(w: () => void) {
  watchers.add(w);
  return () => void watchers.delete(w);
}

export function useNotifications(
  options: {
    /**
     * Called once per NEW row Realtime delivers (not for the initial fetch or a
     * refocus refetch). The row carries `event_key` (0673), which the typed
     * `Notification` leaves out. The Resolve Hub pop-up is the one caller; the
     * bell passes nothing and behaves exactly as before.
     */
    onInsert?: (n: InsertedRow) => void;
  } = {},
) {
  const { id: userId } = useAppUser();
  // Kept in a ref so a caller's inline callback never re-registers.
  const onInsertRef = useRef(options.onInsert);
  useEffect(() => {
    onInsertRef.current = options.onInsert;
  }, [options.onInsert]);

  useEffect(() => hold(userId), [userId]);
  useEffect(() => {
    const f = (n: InsertedRow) => onInsertRef.current?.(n);
    inserters.add(f);
    return () => void inserters.delete(f);
  }, []);

  const { items, unread, loading } = useSyncExternalStore(subscribe, () => state, () => EMPTY);
  const unreadCount = unread ?? items.reduce((n, i) => (i.read_at ? n : n + 1), 0);

  const markRead = useCallback(async (id: string) => {
    const now = new Date().toISOString();
    update((s) => ({
      unread: s.items.some((n) => n.id === id && !n.read_at) && s.unread !== null ? Math.max(s.unread - 1, 0) : s.unread,
      items: s.items.map((n) => (n.id === id && !n.read_at ? { ...n, read_at: now } : n)),
    }));
    // Same network-drop guard as `load`: the tick already shows read, and the
    // next successful load reconciles it with the server.
    try {
      await (client ?? createClient()).from("notifications").update({ read_at: now }).eq("id", id).is("read_at", null);
    } catch {
      /* offline — reconciled on the next load */
    }
  }, []);

  const markAllRead = useCallback(async () => {
    const now = new Date().toISOString();
    update((s) => ({ items: s.items.map((n) => (n.read_at ? n : { ...n, read_at: now })), unread: 0 }));
    try {
      await (client ?? createClient()).from("notifications").update({ read_at: now }).is("read_at", null);
    } catch {
      /* offline — reconciled on the next load */
    }
  }, []);

  return { items, unreadCount, loading, markRead, markAllRead };
}
