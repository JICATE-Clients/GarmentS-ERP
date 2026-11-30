"use client";

import { refreshChatList } from "@/lib/comms/list-refresh";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useTransition, type CSSProperties } from "react";
import { CHAT_WALL_MASK } from "@/lib/comms/chat-wall";
import { cardKind } from "@/lib/comms/cards";
import { ArrowLeft, BellPlus, Bookmark, Check, Copy, FileText, Forward, Hash, Info, Loader2, Lock, Megaphone, MessageCircle, MoreVertical, Pencil, Pin, PinOff, Reply, RotateCw, Search, Share2, Star, Trash2, Users, WifiOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PulseConfirm } from "./pulse-confirm";
import { useRubberBand } from "./use-rubber-band";
import { DropdownMenu, type DropdownItem } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { Truncated } from "@/components/ui/truncated";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { keepInside } from "@/lib/comms/keep-inside";
import { usePhoneKeyboardViewport } from "@/lib/comms/use-phone-keyboard";
import { ReminderSheet } from "./reminder-sheet";
import {
  attachmentUrl,
  deleteMessage,
  editMessage,
  hideMessage,
  joinChannel,
  markRead,
  sendMessage,
  setPinned,
  setSaved,
  setReaction,
  leaveConversation,
  setChatFlags,
  setMuted,
  clearChatForMe,
  loadMentionNames,
} from "@/lib/comms/actions";
import { loadMessages, loadMessagesById } from "@/lib/comms/live-reads";
import { attachmentDownloadUrl } from "@/lib/comms/attachment-actions";
import { shareMessage, useCanShare } from "@/lib/comms/share-file";
import { setConversationPrefs } from "@/lib/comms/channel-actions";
import { chatIsMuted, mentionIds, plainText, type AttachmentInput, type CommAttachment, type CommMessage, type ConversationDetail, type MessagePage } from "@/lib/comms/types";
import { Composer } from "./composer";
import { DeleteMessageDialog } from "./delete-message-dialog";
import { DetailsSheet } from "./details-sheet";
import { ChannelDetailsSheet } from "./channel-details-sheet";
import { ChannelNotifyMenu } from "./channel-notify-menu";
import { announceChannelsChanged } from "./sidebar-channels";
import type { ChannelAbilities } from "@/lib/comms/channels";
import { useQueryClient } from "@tanstack/react-query";
import { freshen, readChat, writeChat } from "@/lib/comms/chat-cache";
import { applyReaction } from "@/lib/comms/reactions";
import { MessageItem, QUICK_REACTIONS, type MessageActions } from "./message-item";
import { EmojiPicker } from "./emoji-picker";
import { emojiName } from "@/lib/comms/emoji";
import { MessageBody, dayKey, initials } from "./message-body";
import { AVATAR_TINT, avatarStyle } from "./conversation-list";
import { PinnedSheet } from "./pinned-sheet";
import { MessageInfoSheet } from "./message-info-sheet";
import { ThreadPanel } from "./thread-panel";
import { ForwardSheet } from "./forward-sheet";
import { ChannelHeaderPeople } from "./add-channel-people";
import { ChatSearchPanel } from "./chat-search-panel";
import { ChatFiles } from "./chat-files";
import { JumpToDayPill, isoDay, type JumpTarget } from "./jump-to-date";
import { suggestReplies } from "@/lib/comms/smart-reply-actions";
import { PhotoImg, useUserPhoto } from "./person-photo";
import { ruleReplies } from "@/lib/comms/smart-reply-rules";
import { PRESENCE_WORD, WithPresence, usePresence } from "./presence";

type Pending = {
  client_id: string;
  body: string | null;
  attachments: AttachmentInput[];
  /** 0876: the message this reply quotes (swipe to reply). */
  quote?: CommMessage | null;
  status: "sending" | "failed" | "sent";
  error?: string;
  server_id?: string;
};

const GROUP_WINDOW_MS = 5 * 60 * 1000;

/** The one system line a channel shows besides "added": 0851's visibility change. */
const VISIBILITY_LINE = / made this channel (public|private)\./;

/** Fresh rows replace stale ones by id; the result is in reading order. */
function merge(a: CommMessage[], b: CommMessage[]): CommMessage[] {
  const byId = new Map(a.map((m) => [m.id, m]));
  for (const m of b) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) =>
    x.created_at === y.created_at ? (x.id < y.id ? -1 : 1) : x.created_at < y.created_at ? -1 : 1,
  );
}

/**
 * A NEW MESSAGE ON SCREEN THE MOMENT IT ARRIVES (2026-11-25, artifact "Pulse at
 * chat speed", change 3). Realtime already carries the row — and delivers it
 * only to someone its SELECT policy lets read it — so a plain text message from
 * someone else is drawn from it at once, the way WhatsApp does, instead of after
 * a server re-read of the whole page. The re-read still follows and replaces it
 * (same id, `merge`) with the hydrated copy. Anything that needs that re-read to
 * draw correctly — files, a card, a quote, a thread copy, a reply, a system
 * line, my own message (its pending bubble is already there) — waits for it.
 */
function instantMessage(row: Record<string, unknown> | undefined, meId: string, names: Map<string, string | null>): CommMessage | null {
  if (!row || typeof row.id !== "string" || typeof row.created_at !== "string") return null;
  if (row.kind !== "message" || row.parent_id || row.deleted_at) return null;
  if (row.quote_of_id || row.thread_reply_id || row.forwarded) return null;
  const body = typeof row.body === "string" ? row.body : null;
  if (!body || !body.trim() || cardKind(body)) return null;
  const author = typeof row.author_id === "string" ? row.author_id : null;
  if (!author || author === meId) return null;
  return {
    id: row.id,
    conversation_id: String(row.conversation_id),
    author_id: author,
    author_name: names.get(author) ?? null,
    kind: "message",
    body,
    parent_id: null,
    reply_count: 0,
    last_reply_at: null,
    edited_at: null,
    deleted_at: null,
    created_at: row.created_at,
    pinned: false,
    saved: false,
    attachments: [],
    reactions: [],
  };
}

/** The message under a long press, and how far below the list's top it sat. */
type HeldPin = { id: string; top: number };

function heldTop(list: HTMLElement, id: string): number | null {
  const row = document.getElementById(`msg-${id}`);
  return row ? row.getBoundingClientRect().top - list.getBoundingClientRect().top : null;
}

function pinHeld(list: HTMLElement, pin: HeldPin) {
  const now = heldTop(list, pin.id);
  if (now !== null && Math.abs(now - pin.top) > 1) list.scrollTop += now - pin.top;
}

function grouped(m: CommMessage, prev: CommMessage | undefined): boolean {
  if (!prev || prev.author_id !== m.author_id || prev.deleted_at || m.kind !== "message") return false;
  if (dayKey(prev.created_at) !== dayKey(m.created_at)) return false;
  return new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() < GROUP_WINDOW_MS;
}

/**
 * One conversation: header, history, composer.
 *
 * ## LIVE, WITHOUT TRUSTING THE LIVE FEED
 *
 * Realtime is a doorbell, not the data (spec §6: "without treating Realtime as
 * the permanent data store"). Any INSERT or UPDATE on this conversation —
 * RLS-filtered by Supabase, so a subscriber hears only messages it may read —
 * triggers a re-read of the newest page through the same server action the
 * history uses, merged by id. That makes duplicate events harmless (a merge is
 * idempotent), and a reconnect, a tab coming back into view or the network
 * returning ring the same bell, so a missed event heals itself.
 *
 * ## OPTIMISTIC SEND, WITH RETRY ON THE SAME KEY
 *
 * A sent message shows at once as "Sending…". The `client_id` is minted once;
 * Retry resends the SAME id, so a send that reached the database before the
 * connection dropped comes back as the existing row instead of a duplicate.
 * The pending bubble stays until the re-read contains its server id — no
 * flicker between "sent" and "arrived".
 */
export function ConversationView({
  conversation,
  initialPage,
  meId,
  abilities = null,
  focus = null,
  syncOnMount = false,
}: {
  /** Drawn from memory with no server page behind it (the shell's in-browser switch,
   *  comms-shell.tsx): read the latest page once on mount and lay it over. */
  syncOnMount?: boolean;
  conversation: ConversationDetail;
  initialPage: MessagePage;
  meId: string;
  /** 0751: what the caller may do on this CHANNEL; null on a DM or group. */
  abilities?: ChannelAbilities | null;
  /** 0762: open AT a message (?m=) — and, for a thread reply, its thread (?t=). */
  focus?: { messageId: string; threadParentId: string | null } | null;
}) {
  const router = useRouter();
  const { error: toastError, toast } = useToast();
  const instance = useId().replace(/[^A-Za-z0-9]/g, "");
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const prependFrom = useRef<number | null>(null);
  const lastMarked = useRef<string | null>(null);
  // On a phone the shell follows the on-screen keyboard (use-phone-keyboard.ts).
  usePhoneKeyboardViewport();

  /* FROM MEMORY FIRST (2026-11-28, lib/comms/chat-cache.ts). A chat opened before in
     this tab starts from what was loaded then — every older page included — with the
     server's fresh latest page laid over its newest window, so going back to a chat
     keeps its history and its place in it. A first visit starts from the server page
     alone, as before. */
  const qc = useQueryClient();
  const [start] = useState(() => freshen(readChat(qc, conversation.id), initialPage));
  const [messages, setMessages] = useState<CommMessage[]>(start.messages);
  // The other person's HR photo in a direct chat's header (lib/comms/photos.ts).
  const otherId = conversation.kind === "direct" ? (conversation.members.find((x) => x.user_id !== meId && !x.removed_at)?.user_id ?? null) : null;
  const headerPhoto = useUserPhoto(otherId);
  const otherPresence = usePresence(otherId);
  const [cursor, setCursor] = useState<string | null>(start.cursor);
  // …and back into memory as it changes (new messages, edits, older pages loaded).
  useEffect(() => {
    writeChat(qc, conversation.id, { conversation, meId, abilities, messages, cursor });
  }, [qc, conversation, meId, abilities, messages, cursor]);
  /* THE BACKGROUND SYNC OF A CHAT OPENED FROM MEMORY. The shell's in-browser switch
     draws the cached chat at once and asks the server for nothing; this reads the
     latest page once and lays it over the newest window (`freshen`), keeping older
     history and its cursor. A failed read leaves what is on screen. */
  const cursorNow = useRef(cursor);
  useEffect(() => {
    cursorNow.current = cursor;
  }, [cursor]);
  useEffect(() => {
    if (!syncOnMount) return;
    let live = true;
    void loadMessages(conversation.id, null).then((r) => {
      if (!live || !r.ok) return;
      let nextCursor: string | null = cursorNow.current;
      setMessages((prev) => {
        const f = freshen({ conversation, meId, abilities, messages: prev, cursor: cursorNow.current }, r.page);
        nextCursor = f.cursor;
        return f.messages;
      });
      setCursor(() => nextCursor);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount: the view is keyed by chat
  }, []);
  const [pending, setPending] = useState<Pending[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  // WhatsApp's light bounce past the last message (use-rubber-band.ts). The band is
  // the list's inner wrapper: only the messages move, never the page or the box.
  const bandRef = useRef<HTMLDivElement>(null);
  // The end-of-chat signal the pull reveals ("No more messages" / "Start of the chat").
  const endHintRef = useRef<HTMLSpanElement>(null);
  const startHintRef = useRef<HTMLSpanElement>(null);
  const bandHints = useMemo(() => ({ bottom: endHintRef, top: startHintRef }), []);
  useRubberBand(listRef, bandRef, { top: !cursor, hints: bandHints });
  const [liveError, setLiveError] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);
  const [threadOf, setThreadOf] = useState<CommMessage | null>(null);
  // SWIPE TO REPLY (0876, user 2026-11-21, artifact "Swipe to reply in Pulse",
  // A): the message quoted above the box, and a counter that puts the caret in it.
  const [quoteOf, setQuoteOf] = useState<CommMessage | null>(null);
  const [quoteFocus, setQuoteFocus] = useState(0);
  // 0872: the reply to flash when a "replied to a thread" line opens its thread.
  const [threadFlash, setThreadFlash] = useState<string | null>(null);
  // 0812: the message whose photos the Forward sheet is sending on.
  const [forwardOf, setForwardOf] = useState<CommMessage[]>([]);
  // SELECT MESSAGES (user 2026-11-20, artifact "Pulse – Select messages",
  // WhatsApp's ⋮ item): null when off, else the ticked ids. While on, a tick
  // box stands beside every message, the header reads "N selected", and the
  // typing bar gives way to Copy · Forward · Save · Delete for all of them.
  const [selected, setSelected] = useState<Set<string> | null>(null);
  // HELD ON A PHONE (user 2026-11-20, "Pulse – Select messages"): a press and
  // hold starts the selection, WhatsApp's way — no tick boxes, the header
  // turns into ← N ★ 🗑 ⧉ ↪ (⋮ with one), the six quick reactions float over
  // a single picked message, and unticking the last one ends it.
  const [holdSelect, setHoldSelect] = useState(false);
  // The held message's ＋ (user 2026-11-21, screenshot: "mobile la + option kaanom"):
  // the button that opened the full emoji list, null while it is shut.
  const [moreReact, setMoreReact] = useState<HTMLButtonElement | null>(null);
  // ⋮ ▸ Edit from that header: bumps the message's `editRequest` once the
  // selection wrapper has gone (the row remounts when it leaves).
  const [editAsk, setEditAsk] = useState<{ id: string; n: number } | null>(null);
  const [confirmDeleteMany, setConfirmDeleteMany] = useState(false);
  const [infoOf, setInfoOf] = useState<CommMessage | null>(null);
  const [threadVersion, setThreadVersion] = useState(0);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // ?vis=1 — the channel list's ⌄ ▸ Make private lands here and opens
  // Channel details on "Who can see it" (0854, the who-stays checklist).
  const visAsk = useSearchParams().get("vis") === "1";
  const [seenVisAsk, setSeenVisAsk] = useState(false);
  const [visStart, setVisStart] = useState(false);
  if (visAsk !== seenVisAsk) {
    setSeenVisAsk(visAsk);
    if (visAsk) {
      setDetailsOpen(true);
      setVisStart(true);
    }
  }
  const pathname = usePathname();
  useEffect(() => {
    // Drop ?vis=1 once read, so a reload does not open the sheet again.
    if (visAsk) router.replace(pathname, { scroll: false });
  }, [visAsk, pathname, router]);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  // WhatsApp's chat header (user 2026-10-31, the Pulse mockup): 🔍 opens
  // Search messages beside the chat, ⋮ holds what the pin and ⓘ icons did
  // and the chat's own settings.
  const [searchOpen, setSearchOpen] = useState(false);
  // Messages | Files under the header (user 2026-11-23, artifact "Pulse Messages
  // Files", option A). The view is keyed by chat, so each chat opens on Messages.
  const [chatTab, setChatTab] = useState<"messages" | "files">("messages");
  // An announcement channel's ⋮ Mute is its "Mute and hide" (0942): every
  // channel now starts on "Just mentions", which sets the old `muted` flag too.
  const [mutedNow, setMutedNow] = useState<boolean>(() =>
    conversation.me ? chatIsMuted({ kind: conversation.kind, muted: !!conversation.me.muted, notify_level: conversation.me.notify_level }) : false,
  );
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [menuBusy, startMenu] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState<CommMessage | null>(null);
  const [joining, startJoin] = useTransition();
  // The channel's one-line intro, hidden with its ✕ for this visit. Keyed by
  // conversation so hiding it in one channel does not hide it in the next.
  const [introHiddenFor, setIntroHiddenFor] = useState<string | null>(null);

  const id = conversation.id;
  const introOpen = introHiddenFor !== id;
  const setIntroOpen = (open: boolean) => setIntroHiddenFor(open ? null : id);
  const me = conversation.me;
  const canPost = !!me?.active && !conversation.is_archived;
  // 0775: a community's Announcements takes messages from its admins only
  // (the database refuses anyone else — comm_announcement_guard). Everyone in
  // it still reacts, saves and reads as in any chat.
  const announcement = !!conversation.is_announcement;
  const canWrite = canPost && (!announcement || !!conversation.community?.is_admin);
  // @MENTIONS OF PEOPLE NOT IN THIS CHAT (user 2026-11-26, screenshot 144903:
  // a forwarded "@Someone"; artifact https://claude.ai/artifact/K4Jq8Q6745X876UycgHZ3k,
  // option A). The members name most mentions; anyone else a loaded message
  // names is looked up once from the company list and kept here. Members win.
  const [outsideNames, setOutsideNames] = useState<Record<string, string | null>>({});
  const askedNames = useRef(new Set<string>());
  useEffect(() => {
    const known = new Set(conversation.members.map((m) => m.user_id.toLowerCase()));
    const missing = Array.from(new Set(messages.flatMap((m) => mentionIds(m.body)))).filter(
      (x) => !known.has(x) && !askedNames.current.has(x),
    );
    if (missing.length === 0) return;
    for (const x of missing) askedNames.current.add(x);
    // Not cancelled on a re-run: the ids are already marked asked, so a dropped
    // answer would never be asked for again.
    void loadMentionNames(missing).then((found) => {
      if (Object.keys(found).length) setOutsideNames((prev) => ({ ...prev, ...found }));
    });
  }, [messages, conversation.members]);
  const names = useMemo(() => {
    const map = new Map<string, string | null>(Object.entries(outsideNames));
    for (const m of conversation.members) map.set(m.user_id, m.full_name);
    return map;
  }, [conversation.members, outsideNames]);
  const memberIds = useMemo(() => conversation.members.filter((m) => !m.removed_at).map((m) => m.user_id), [conversation.members]);
  // Read by the Realtime handlers without re-subscribing when they change.
  const namesRef = useRef(names);
  const realtimeUp = useRef(true);
  useEffect(() => {
    namesRef.current = names;
    realtimeUp.current = connected;
  }, [names, connected]);

  const refreshLatest = useCallback(async () => {
    const r = await loadMessages(id, null);
    if (!r.ok) {
      setLiveError(r.error);
      return;
    }
    setLiveError(null);
    const fresh = r.page.messages;
    setMessages((prev) => merge(prev, fresh));
    setPending((p) => p.filter((x) => !(x.status === "sent" && fresh.some((m) => m.id === x.server_id))));
  }, [id]);

  // ---- Realtime doorbell + recovery -------------------------------------------
  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dropped = false;
    // UPDATE events name the message (a reaction, an edit, a delete bumps its
    // updated_at — 0737 / 0760). Those ids are re-read individually, so a
    // change to a message scrolled far above the newest page arrives too.
    const changed = new Set<string>();
    const ring = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshLatest();
        setThreadVersion((v) => v + 1);
        const ids = Array.from(changed);
        changed.clear();
        if (ids.length) {
          void loadMessagesById(id, ids).then((r) => {
            if (r.ok) setMessages((prev) => merge(prev, r.messages));
          });
        }
      }, 250);
    };
    const onUpdate = (payload: { new?: { id?: unknown } }) => {
      if (typeof payload.new?.id === "string") changed.add(payload.new.id);
      ring();
    };
    const onInsert = (payload: { new?: Record<string, unknown> }) => {
      const m = instantMessage(payload.new, meId, namesRef.current);
      if (m) setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : merge(prev, [m])));
      ring();
    };
    const filter = `conversation_id=eq.${id}`;
    const channel = supabase
      .channel(`comm:${id}:${instance}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "comm_messages", filter }, onInsert)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "comm_messages", filter }, onUpdate)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setConnected(true);
          if (dropped) ring(); // reconnected: fetch whatever we missed
          dropped = false;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          dropped = true;
          setConnected(false);
        }
      });
    const onVisible = () => {
      if (document.visibilityState === "visible") ring();
    };
    window.addEventListener("online", ring);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", ring);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
  }, [id, instance, refreshLatest, meId]);

  // ---- Read marker: move it when the newest message changes and we can see it --
  const newest = messages[messages.length - 1]?.created_at ?? null;
  useEffect(() => {
    if (!me?.active || !newest || newest === lastMarked.current) return;
    if (document.visibilityState !== "visible") return;
    const first = lastMarked.current === null;
    lastMarked.current = newest;
    void markRead(id).then((r) => {
      // Once on opening, so the list's badge for this conversation clears — the
      // list alone, not the whole route (lib/comms/list-refresh.ts).
      if (r.ok && first) refreshChatList();
    });
  }, [id, me?.active, newest]);

  // ---- Scroll: hold the bottom, and hold the reading position on a prepend ----
  const holdPin = useRef<HeldPin | null>(null);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (prependFrom.current !== null) {
      el.scrollTop += el.scrollHeight - prependFrom.current;
      prependFrom.current = null;
    } else if (stick.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, pending]);

  // The list SHRINKS when a phone's keyboard opens (globals.css, "PHONE CHAT")
  // and grows when it shuts; someone reading the newest message keeps it in
  // view instead of having the keyboard slide over it.
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      // A hold hides the message box and the iPhone keyboard slides away, so
      // the list grows for a moment: the held message stays where it was.
      const pin = holdPin.current;
      if (pin) pinHeld(el, pin);
      else if (stick.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- Open at a message (a search result, a saved item, an alert) ------------
  // The message is looked for in what is loaded, then up to TEN older pages
  // (400 messages) are read until it appears; it is then scrolled into view
  // and flashed. A thread reply opens its thread with the reply flashed there.
  // Every read is RLS-scoped, so a message the caller cannot read is simply
  // never found — the conversation opens as normal.
  const [flashId, setFlashId] = useState<string | null>(null);
  const savingIds = useRef(new Set<string>());
  const [focusNote, setFocusNote] = useState<string | null>(null);
  const focusDone = useRef(false);
  useEffect(() => {
    if (!focus || focusDone.current) return;
    focusDone.current = true;
    let live = true;
    const target = focus.threadParentId ?? focus.messageId;
    void (async () => {
      let loaded = messages;
      let cur = cursor;
      for (let i = 0; i < 10 && !loaded.some((m) => m.id === target) && cur; i++) {
        const r = await loadMessages(id, cur);
        if (!live || !r.ok) break;
        loaded = merge(r.page.messages, loaded);
        cur = r.page.next_cursor;
        stick.current = false;
        setMessages(loaded);
        setCursor(cur);
      }
      if (!live) return;
      const found = loaded.find((m) => m.id === target);
      if (!found) {
        setFocusNote("That message is further back than the last 400 — scroll up to reach it.");
        return;
      }
      setFlashId(found.id);
      requestAnimationFrame(() => document.getElementById(`msg-${found.id}`)?.scrollIntoView({ block: "center" }));
      if (focus.threadParentId) setThreadOf(found);
      setTimeout(() => live && setFlashId(null), 4000);
    })();
    return () => {
      live = false;
    };
    // Runs once per opened conversation (the view is keyed by id); `messages`
    // and `cursor` are read as they were at that moment on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, id]);

  /**
   * Scroll to a message picked in Search messages: read older pages (up to
   * ten, 400 messages — the same reach as opening AT a message) until it is
   * loaded, then centre and flash it. A thread reply opens its thread.
   */
  async function jumpTo(m: Pick<CommMessage, "id" | "parent_id">) {
    const target = m.parent_id ?? m.id;
    let loaded = messages;
    let cur = cursor;
    for (let i = 0; i < 10 && !loaded.some((x) => x.id === target) && cur; i++) {
      const r = await loadMessages(id, cur);
      if (!r.ok) break;
      loaded = merge(r.page.messages, loaded);
      cur = r.page.next_cursor;
      stick.current = false;
      setMessages(loaded);
      setCursor(cur);
    }
    const found = loaded.find((x) => x.id === target);
    if (!found) {
      toastError("That message is further back than the last 400 — scroll up to reach it.");
      return;
    }
    stick.current = false;
    setFlashId(found.id);
    requestAnimationFrame(() => document.getElementById(`msg-${found.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
    if (m.parent_id) setThreadOf(found);
    setTimeout(() => setFlashId((f) => (f === found.id ? null : f)), 4000);
  }

  /**
   * "Jump to…" from a day pill (user 2026-11-16, artifact "Jump to Date"):
   * read older pages until the chosen day is wholly loaded — the oldest loaded
   * message is from an EARLIER day — or the conversation runs out, then scroll
   * to that day's pill. A day with no messages lands on the next day that has
   * some, and says so. Same reach cap as Search's jump, scaled up: 25 pages.
   */
  const [jumping, setJumping] = useState(false);
  async function jumpToDay(t: JumpTarget) {
    if (jumping) return;
    const want = t.kind === "beginning" ? null : isoDay(t.date);
    let loaded = messages;
    let cur = cursor;
    const reached = () => !cur || (want !== null && !!loaded[0] && isoDay(new Date(loaded[0].created_at)) < want);
    setJumping(true);
    for (let i = 0; i < 25 && !reached(); i++) {
      const r = await loadMessages(id, cur);
      if (!r.ok) {
        setJumping(false);
        toastError(r.error);
        return;
      }
      loaded = merge(r.page.messages, loaded);
      cur = r.page.next_cursor;
      stick.current = false;
      setMessages(loaded);
      setCursor(cur);
    }
    setJumping(false);
    if (!reached()) toast("That date is further back than 1,000 messages — showing the earliest loaded.", "info");
    stick.current = false;
    // Two frames: the loaded pages commit, then every day pill is in the DOM.
    requestAnimationFrame(() => requestAnimationFrame(() => scrollToDay(want)));
  }

  function scrollToDay(want: string | null) {
    const el = listRef.current;
    if (!el) return;
    const pills = Array.from(el.querySelectorAll<HTMLElement>("[data-day]"));
    const hit = want === null ? pills[0] : pills.find((p) => (p.dataset.day ?? "") >= want);
    const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (!hit) {
      el.scrollTo({ top: el.scrollHeight, behavior });
      if (want) toast(`No messages on or after ${fmtDate(want)}.`, "info");
      return;
    }
    const top = want === null ? 0 : el.scrollTop + hit.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
    el.scrollTo({ top, behavior });
    if (want && hit.dataset.day !== want) toast(`No messages on ${fmtDate(want)} — showing ${fmtDate(hit.dataset.day ?? "")}.`, "info");
  }

  async function loadOlder() {
    if (!cursor || loadingOlder) return;
    setLoadingOlder(true);
    const r = await loadMessages(id, cursor);
    setLoadingOlder(false);
    if (!r.ok) {
      setOlderError(r.error);
      return;
    }
    setOlderError(null);
    prependFrom.current = listRef.current?.scrollHeight ?? null;
    setMessages((prev) => merge(r.page.messages, prev));
    setCursor(r.page.next_cursor);
  }

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 40 && cursor && !loadingOlder && !olderError) void loadOlder();
  }

  // ---- Sending ------------------------------------------------------------------
  async function deliver(p: Pending) {
    setPending((x) => x.map((y) => (y.client_id === p.client_id ? { ...y, status: "sending", error: undefined } : y)));
    const r = await sendMessage({
      conversation_id: id,
      client_id: p.client_id,
      body: p.body,
      attachments: p.attachments,
      quote_of_id: p.quote?.id ?? null,
    });
    if (r.ok) {
      setPending((x) => x.map((y) => (y.client_id === p.client_id ? { ...y, status: "sent", server_id: r.id } : y)));
      // ONE RE-READ PER SEND, NOT TWO (artifact "Pulse at chat speed", change
      // 4): the message's own Realtime INSERT already rings the re-read above.
      // Only while Realtime is down does the send fetch it itself.
      if (!realtimeUp.current) void refreshLatest();
    } else {
      setPending((x) => x.map((y) => (y.client_id === p.client_id ? { ...y, status: "failed", error: r.error } : y)));
    }
  }

  async function send(body: string | null, attachments: AttachmentInput[]): Promise<boolean> {
    const p: Pending = { client_id: crypto.randomUUID(), body, attachments, status: "sending", quote: quoteOf };
    setQuoteOf(null);
    stick.current = true;
    setPending((x) => [...x, p]);
    void deliver(p);
    return true; // queued: the box clears, the bubble carries the outcome
  }

  // ---- Message actions ------------------------------------------------------------
  async function openFile(a: CommAttachment) {
    const r = await attachmentUrl(a.storage_path);
    if (!r.ok) return toastError(r.error);
    const w = window.open(r.url, "_blank", "noopener,noreferrer");
    if (!w) toastError("Allow pop-ups for this site to open attachments.");
  }

  // SHARE TO ANOTHER APP (user 2026-11-21, WhatsApp's long-press ⋮ ▸ Share;
  // "apply mobile and laptop view"): a message's photos and files, with its
  // text, through the phone's or laptop's own share sheet
  // (lib/comms/share-file.ts). The phone reaches it by hold → ⋮, the laptop by
  // the message's ⌄ menu — one function behind both.
  const canShareOut = useCanShare();
  const shareable = (m: CommMessage) =>
    canShareOut && !m.deleted_at && !cardKind(m.body) && (m.attachments.length > 0 || !!plainText(m.body ?? "", names).trim());
  // A menu closes on the tap, so a message the browser refused has no icon left
  // to turn green: a small green Share button stands in for 15 seconds, with no
  // sentence (artifact "Pulse: Share once more", option A).
  const [shareAgain, setShareAgain] = useState<CommMessage | null>(null);
  // 0934: the message the Add a reminder sheet is open on.
  const [remindOf, setRemindOf] = useState<string | null>(null);
  useEffect(() => {
    if (!shareAgain) return;
    const t = setTimeout(() => setShareAgain(null), 15000);
    return () => clearTimeout(t);
  }, [shareAgain]);
  async function shareMsg(m: CommMessage) {
    setShareAgain(null);
    const r = await shareMessage(m, plainText(m.body ?? "", names), attachmentDownloadUrl);
    if (r.ok) return;
    if (r.again) setShareAgain(m);
    else if (r.notice) toast(r.notice, "info");
    else if (r.error) toastError(r.error);
  }

  const actions: MessageActions = {
    onOpenFile: (a) => void openFile(a),
    onForward: (m) => setForwardOf([m]),
    mayShare: shareable,
    onShare: (m) => void shareMsg(m),
    onRemind: (m) => setRemindOf(m.id),
    onInfo: (m) => setInfoOf(m),
    // 0776: a vote / an answer comes back as the message with fresh counts.
    onReplace: (fresh) => setMessages((prev) => prev.map((x) => (x.id === fresh.id ? fresh : x))),
    // One side panel at a time: a thread replaces Search messages.
    onReply: (m) => {
      setSearchOpen(false);
      setThreadFlash(null);
      setThreadOf(m);
    },
    // 0876: swipe right quotes the message in this chat's box.
    onQuote: canPost
      ? (m) => {
          setQuoteOf(m);
          setQuoteFocus((n) => n + 1);
        }
      : undefined,
    onJumpToQuote: (qid) => void jumpTo({ id: qid, parent_id: null }),
    // 0872: "replied to a thread" opens that thread and flashes the reply. The
    // thread's first message may be older than the pages loaded here; the panel
    // reads the thread itself from the id, so a stand-in carrying it is enough.
    onOpenThread: (m) => {
      const ref = m.thread_ref;
      if (!ref) return;
      setSearchOpen(false);
      setThreadFlash(ref.reply_id);
      setThreadOf(
        messages.find((x) => x.id === ref.parent_id) ?? {
          ...m,
          id: ref.parent_id,
          body: ref.parent_body,
          thread_ref: null,
          attachments: [],
          reactions: [],
          poll: null,
          event: null,
        },
      );
    },
    // OPTIMISTIC, THEN THE TRUTH: the chip moves at once; the server's answer
    // (the message's reactions as stored) replaces it either way, and a refusal
    // puts back exactly what was there. A set, never a flip, so a double click
    // cannot undo itself. The Realtime echo of our own change only re-reads
    // the same rows, so it cannot double a count.
    onReact: async (m, emoji, on) => {
      const before = m.reactions;
      const patch = (fn: (x: CommMessage) => CommMessage) =>
        setMessages((prev) => prev.map((x) => (x.id === m.id ? fn(x) : x)));
      patch((x) => ({ ...x, reactions: applyReaction(x.reactions, emoji, on, meId) }));
      const r = await setReaction(m.id, emoji, on);
      if (!r.ok) {
        patch((x) => ({ ...x, reactions: before }));
        toastError(r.error);
      } else if (r.reactions) {
        const truth = r.reactions;
        patch((x) => ({ ...x, reactions: truth }));
      }
    },
    // Personal: only this person's row changes, and nothing is broadcast. One
    // request per message at a time, so a double click cannot save and then
    // immediately unsave; the bookmark flips when the server has confirmed.
    onSave: async (m) => {
      if (savingIds.current.has(m.id)) return;
      savingIds.current.add(m.id);
      const want = !m.saved;
      const r = await setSaved(m.id, want);
      savingIds.current.delete(m.id);
      if (!r.ok) toastError(r.error);
      else setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, saved: want } : x)));
    },
    onPin: async (m) => {
      const r = await setPinned(m.id, !m.pinned);
      if (!r.ok) toastError(r.error);
      else void refreshLatest();
    },
    onEdit: async (m, body) => {
      const r = await editMessage(m.id, body);
      if (!r.ok) {
        toastError(r.error);
        return false;
      }
      void refreshLatest();
      return true;
    },
    onDelete: (m) => setConfirmDelete(m),
    // Delete only on what you may delete (2026-11-20, "Pulse – Delete own only").
    mayDelete,
    onSelect: (m) => {
      if (selected !== null || !selectable(m)) return;
      // The finger is still down: some phones send a click when it lifts,
      // which would untick the message the hold just picked. Swallow that one
      // click; the next touch withdraws the trap if no click ever came.
      const swallow = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
      };
      document.addEventListener("click", swallow, { capture: true, once: true });
      document.addEventListener("pointerdown", () => document.removeEventListener("click", swallow, true), { capture: true, once: true });
      const list = listRef.current;
      const top = list ? heldTop(list, m.id) : null;
      // 800 ms covers the iPhone keyboard sliding away.
      const pin = top === null ? null : { id: m.id, top };
      holdPin.current = pin;
      setTimeout(() => {
        if (holdPin.current === pin) holdPin.current = null;
      }, 800);
      setHoldSelect(true);
      setSelected(new Set([m.id]));
    },
  };

  // Delete for everyone: the soft delete every member sees.
  async function doDelete() {
    const m = confirmDelete;
    if (!m) return;
    setConfirmDelete(null);
    const r = await deleteMessage(m.id);
    if (!r.ok) toastError(r.error);
    else setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, deleted_at: new Date().toISOString(), body: null, attachments: [], reactions: [] } : x)));
  }

  // Delete for me (0807): gone from this person's view only.
  async function doHide() {
    const m = confirmDelete;
    if (!m) return;
    setConfirmDelete(null);
    const r = await hideMessage(m.id);
    if (!r.ok) toastError(r.error);
    else setMessages((prev) => prev.filter((x) => x.id !== m.id));
  }

  // ---- Select messages -------------------------------------------------------
  const selecting = selected !== null;
  const selectable = (m: CommMessage) => !m.deleted_at && m.kind !== "system";
  const picked = selected ? messages.filter((m) => selected.has(m.id)) : [];
  const pickedHasCard = picked.some((m) => !!cardKind(m.body));
  // Delete only when EVERY ticked message is one you may delete (own, or a
  // group admin's) — 2026-11-20, "Pulse – Delete own only".
  const pickedDeletable = picked.length > 0 && picked.every(mayDelete);
  function toggleSelect(m: CommMessage) {
    if (!selectable(m)) return;
    const next = new Set(selected ?? []);
    if (next.has(m.id)) next.delete(m.id);
    else next.add(m.id);
    if (holdSelect && next.size === 0) stopSelecting();
    else setSelected(next);
  }
  function stopSelecting() {
    setMoreReact(null);
    setSelected(null);
    setHoldSelect(false);
    setConfirmDeleteMany(false);
  }
  useLayoutEffect(() => {
    const el = listRef.current;
    if (selecting && el && holdPin.current) pinHeld(el, holdPin.current);
  }, [selecting]);
  // Esc leaves selection, one layer like every other Esc in Pulse.
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || confirmDeleteMany || forwardOf.length > 0) return;
      e.preventDefault();
      stopSelecting();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selecting, confirmDeleteMany, forwardOf.length]);

  // Copy is the TEXT, never a "[date, time] Name:" header (user 2026-11-21:
  // a long-pressed message pasted with its timestamp and author on top).
  // Several messages from more than one person keep only the "Name:" so the
  // paste still says who said what; a date never rides along.
  async function copySelected() {
    const texts = picked.filter((m) => m.body && !cardKind(m.body));
    if (texts.length === 0) return;
    const manyPeople = new Set(texts.map((m) => m.author_id)).size > 1;
    const lines = texts.map((m) =>
      manyPeople
        ? `${m.author_id === meId ? "You" : m.author_name ?? "Former user"}: ${plainText(m.body, names)}`
        : plainText(m.body, names),
    );
    try {
      await navigator.clipboard.writeText(lines.join("\n\n"));
      toast(lines.length === 1 ? "Message copied." : `${lines.length} messages copied.`, "success");
      stopSelecting();
    } catch {
      toastError("Copy was blocked by the browser.");
    }
  }
  // ★ on every picked message already saved is Unsave, WhatsApp's star.
  const pickedAllSaved = picked.length > 0 && picked.every((m) => m.saved);
  async function saveSelected() {
    const on = !pickedAllSaved;
    const want = picked.filter((m) => m.saved !== on);
    const results = await Promise.all(want.map((m) => setSaved(m.id, on).then((r) => ({ id: m.id, ok: r.ok }))));
    const ok = new Set(results.filter((r) => r.ok).map((r) => r.id));
    setMessages((prev) => prev.map((x) => (ok.has(x.id) ? { ...x, saved: on } : x)));
    if (ok.size < want.length) toastError(`${want.length - ok.size} could not be ${on ? "saved" : "unsaved"}.`);
    else if (!on) toast(picked.length === 1 ? "Removed from Saved messages." : `${picked.length} removed from Saved messages.`, "success");
    else toast(picked.length === 1 ? "Saved." : `${picked.length} saved to Saved messages.`, "success");
    stopSelecting();
  }
  async function pinOne(m: CommMessage) {
    const r = await setPinned(m.id, !m.pinned);
    if (!r.ok) toastError(r.error);
    else void refreshLatest();
  }
  // ⋮ with ONE message held: what the old phone sheet offered beyond the bar.
  const one = holdSelect && picked.length === 1 ? picked[0] : null;
  // ✏ IN THE BAR, NOT UNDER ⋮ (user 2026-11-21, Pulse feedback: "editing an
  // already sent message is difficult … easier to find"). One of my own text
  // messages held → the pencil is the first icon in the header.
  const oneEditable = !!one && one.author_id === meId && canPost && !one.deleted_at && !cardKind(one.body);
  // ↩ IN THE BAR TOO (user 2026-11-21, WhatsApp's long-press bar): Reply was
  // under ⋮. One message held → ↩ opens its thread, as the ⋮ item did.
  const oneReplyable = !!one && canPost && !one.parent_id && !one.deleted_at;
  function replyOne() {
    if (!one) return;
    const m = one;
    stopSelecting();
    setSearchOpen(false);
    setThreadFlash(null);
    setThreadOf(m);
  }
  function editOne() {
    if (!one) return;
    const id = one.id;
    stopSelecting();
    setTimeout(() => setEditAsk((cur) => ({ id, n: (cur?.n ?? 0) + 1 })), 0);
  }
  // ⋮ ▸ SHARE (user 2026-11-21, WhatsApp's long-press ⋮ ▸ Share): the held
  // message's photos and files, with its text, to WhatsApp / Gmail / any app
  // through the phone's own share sheet (lib/comms/share-file.ts).
  const oneMenu: DropdownItem[] = !one
    ? []
    : [
        ...(shareable(one) ? [{ label: "Share", icon: Share2, onClick: () => { stopSelecting(); void shareMsg(one); } }] : []),
        { label: "Add a reminder", icon: BellPlus, onClick: () => { stopSelecting(); setRemindOf(one.id); } },
        ...(canPost ? [{ label: one.pinned ? "Unpin" : "Pin", icon: one.pinned ? PinOff : Pin, onClick: () => { stopSelecting(); void pinOne(one); } }] : []),
        ...(one.author_id === meId ? [{ label: "Message info", icon: Info, onClick: () => { stopSelecting(); setInfoOf(one); } }] : []),
      ];
  async function deleteSelected(everyone: boolean) {
    const list = picked;
    setConfirmDeleteMany(false);
    const results = await Promise.all(list.map((m) => (everyone ? deleteMessage(m.id) : hideMessage(m.id)).then((r) => ({ id: m.id, ok: r.ok }))));
    const ok = new Set(results.filter((r) => r.ok).map((r) => r.id));
    setMessages((prev) =>
      everyone
        ? prev.map((x) => (ok.has(x.id) ? { ...x, deleted_at: new Date().toISOString(), body: null, attachments: [], reactions: [] } : x))
        : prev.filter((x) => !ok.has(x.id)),
    );
    if (ok.size < list.length) toastError(`${list.length - ok.size} could not be deleted.`);
    stopSelecting();
  }

  // TWO BLUE TICKS (user 2026-11-03, WhatsApp): a message I sent is "seen" once
  // EVERY other active member has opened the conversation since it was sent.
  // There is no delivery / presence record, so two grey ticks are not drawn.
  function isSeen(m: CommMessage): boolean {
    if (m.author_id !== meId) return false;
    const others = conversation.members.filter((x) => x.user_id !== meId && !x.removed_at);
    return others.length > 0 && others.every((x) => !!x.last_read_at && x.last_read_at >= m.created_at);
  }

  function mayDelete(m: CommMessage): boolean {
    // A CHANNEL: THE SENDER ONLY (user 2026-11-20, artifact "Pulse Channel
    // Delete"; 0873). An admin or a communication:delete holder gets Delete for
    // me there, like any member. A group's admin keeps Delete for everyone.
    if (conversation.kind === "channel") return m.author_id === meId;
    return m.author_id === meId || conversation.can_manage;
  }

  function join() {
    startJoin(async () => {
      const r = await joinChannel(id);
      if (!r.ok) toastError(r.error);
      else {
        announceChannelsChanged();
        router.refresh();
      }
    });
  }

  const KindIcon = conversation.kind === "channel" ? (conversation.visibility === "private" ? Lock : Hash) : Users;
  const activeCount = conversation.members.filter((m) => !m.removed_at).length;
  // The pinned strip: the newest pinned message among those loaded.
  const pinnedLoaded = messages.filter((m) => m.pinned && !m.deleted_at);
  const latestPin = pinnedLoaded.length > 0 ? pinnedLoaded[pinnedLoaded.length - 1] : null;
  const pinCount = pinnedLoaded.length;
  const subtitle =
    conversation.topic ??
    conversation.description ??
    (conversation.kind === "direct"
      ? "Direct message"
      : `${activeCount} ${activeCount === 1 ? "member" : "members"}${conversation.department_name ? ` · ${conversation.department_name}` : ""}`);

  // ⋮ — WhatsApp's chat menu in Pulse's words. Each item does what its own
  // screen already did (details sheet, pinned sheet, flags, mute, leave); the
  // server refuses anything the person may not do.
  const isGroupish = conversation.kind !== "direct" && !announcement;
  const chatMenu: DropdownItem[] = [
    announcement && conversation.community
      ? { label: "Community info", onClick: () => router.push(`/comms/community/${conversation.community!.id}`) }
      : {
          label: conversation.kind === "direct" ? "Contact info" : conversation.kind === "channel" ? "Channel info" : "Group info",
          onClick: () => setDetailsOpen(true),
        },
    ...(messages.some(selectable) ? [{ label: "Select messages", onClick: () => setSelected(new Set<string>()) }] : []),
    // No "Search" here (user 2026-11-13, artifact "Chat Header Search"): it is
    // the header's own 🔍 beside this ⋮, WhatsApp's way.
    // Add to favourites left this menu (user 2026-11-04); it stays on the list
    // row's own ⌄ menu. Saved messages stays here: the list header's bookmark
    // icon was removed the same day, and this is the one way to /comms/saved.
    { label: "Pinned messages", onClick: () => setPinnedOpen(true) },
    { label: "Saved messages", onClick: () => router.push("/comms/saved") },
    { label: "Reminders", onClick: () => router.push("/comms/reminders") },
    ...(me?.active
      ? [
          // A channel's notifications are the header 🔔 (user 2026-11-26): one job, one control.
          ...(conversation.kind === "channel" && !announcement
            ? []
            : [
                {
                  label: mutedNow ? "Unmute notifications" : "Mute notifications",
                  disabled: menuBusy,
                  onClick: () =>
                    startMenu(async () => {
                      const next = !mutedNow;
                      const r =
                        conversation.kind === "channel"
                          ? await setConversationPrefs({ conversation_id: id, notify_level: next ? "none" : "mentions" })
                          : await setMuted(id, next);
                      if (!r.ok) return toastError(r.error);
                      setMutedNow(next);
                    }),
                },
              ]),
          {
            // The list rows no longer carry an archive button, so this menu is
            // the one way in AND out of Archived.
            label: conversation.me?.archived ? "Unarchive chat" : "Archive chat",
            disabled: menuBusy,
            onClick: () =>
              startMenu(async () => {
                const r = await setChatFlags({ conversation_id: id, archived: !conversation.me?.archived });
                if (!r.ok) return toastError(r.error);
                router.push("/comms");
                router.refresh();
              }),
          },
          // Clear chat (user 2026-11-12, artifact "Pulse Clear Chat", option A): hides every
          // message from MY view only (0838) — the chat, its pin / mute and members stay.
          { label: "Clear chat", disabled: menuBusy, onClick: () => setConfirmClear(true) },
        ]
      : []),
    { label: conversation.kind === "channel" ? "Close channel" : "Close chat", separatorBefore: true, onClick: () => router.push("/comms") },
    ...(me?.active && isGroupish
      ? [{ label: conversation.kind === "channel" ? "Leave channel" : "Leave group", danger: true, onClick: () => setConfirmLeave(true) }]
      : []),
  ];

  // Pulse's direct and group chats wear the redesign (2026-10-29): bubbles, a
  // coloured avatar in the header, quick replies. A channel keeps its rows.
  const chat = conversation.kind === "channel" ? null : conversation.kind;
  // A CHANNEL WEARS THE WALL TOO (user 2026-11-06, "apply" on the channel
  // artifacts): the doodle, WhatsApp's day chips and centred notes — and,
  // later the same day ("remove this … i need this", the "bubbles instead of
  // full-width cards" artifact), the GROUP BUBBLES: others on the left with a
  // photo and a coloured name, yours on the right. The full-width white cards
  // tried first are gone. Quick replies and the header stay chat-only.
  //
  // CHANNELS ARE FLAT AGAIN (user 2026-11-14, artifact "Pulse Type and
  // Spacing", Mobile ▸ Channel chat, "phone and laptop"): Slack's rows — a
  // photo, the name and time, then the text — on a plain page, everywhere.
  // This withdraws 2026-11-06's wall and group bubbles for CHANNELS only;
  // direct and group chats keep both.
  //
  // CHATS ARE FLAT TOO (user 2026-11-14, artifact "Pulse Flat Messages",
  // "apply"): direct and group chats now draw the same Slack rows as a channel
  // — no bubble, no border, no doodle wall, everyone on the left under their
  // photo and name. The read ticks went too (user 2026-11-14: "remove this
  // tick mark") — MessageItem's `ticks` is no longer passed. The header,
  // quick replies and system notes stay chat-only.
  const channel = conversation.kind === "channel";
  const wall = false;
  const bubble = null;

  // ONLY "WHO ADDED WHOM" IN A CHANNEL (same day, "remove the channel only
  // added and add panna person"): the one event note a channel shows is
  // "Roja added Ramesh", drawn from the member rows (0737's added_by /
  // joined_at) — nothing new is written. Every other system line is hidden in
  // a channel; chats keep theirs. Notes before the oldest LOADED message wait
  // until "Load earlier" reaches them, so a note never sits above history it
  // came after.
  const timeline = useMemo(() => {
    type Row = { kind: "msg"; at: string; m: CommMessage } | { kind: "added"; at: string; key: string; by: string; who: string[] };
    const shown: Row[] = messages
      // …except "X made this channel public / private" (0851, artifact
      // "Channel Visibility Switch"): members see why the channel changed.
      .filter((m) => !(channel && m.kind === "system" && !VISIBILITY_LINE.test(m.body ?? "")))
      .map((m) => ({ kind: "msg" as const, at: m.created_at, m }));
    if (!channel) return shown;
    const floor = cursor && messages[0] ? messages[0].created_at : null;
    const notes: Row[] = [];
    const adds = conversation.members
      .filter((x) => x.added_by && x.added_by !== x.user_id)
      .sort((a, b) => a.joined_at.localeCompare(b.joined_at));
    for (const x of adds) {
      const who = x.full_name ?? "Someone";
      const last = notes[notes.length - 1];
      // One note for people added together: same adder, within a minute.
      if (last?.kind === "added" && last.key.startsWith(`${x.added_by}|`) && Date.parse(x.joined_at) - Date.parse(last.at) < 60_000) {
        last.who.push(who);
        continue;
      }
      notes.push({ kind: "added", at: x.joined_at, key: `${x.added_by}|${x.user_id}|${x.joined_at}`, by: x.added_by === meId ? "You" : (x.added_by_name ?? "Someone"), who: [who] });
    }
    return [...shown, ...notes.filter((n) => !floor || n.at >= floor)].sort((a, b) => a.at.localeCompare(b.at));
  }, [messages, channel, cursor, conversation.members, meId]);

  /*
   * "N UNREAD MESSAGES" (user 2026-11-30, artifact "Pulse Day And Unread").
   * A band above the first message someone else sent after I last read this
   * chat. The read mark is FROZEN when the chat opens — `markRead` moves it the
   * moment the chat is on screen, and a band that vanished then would never be
   * seen. It is re-taken only when a different chat opens (state adjusted
   * during render, keyed on `id`), so it stays put while I read and send.
   */
  const myReadAt = conversation.members.find((x) => x.user_id === meId)?.last_read_at ?? null;
  const [readMark, setReadMark] = useState({ id, at: myReadAt });
  if (readMark.id !== id) setReadMark({ id, at: myReadAt });
  const unread = useMemo(() => {
    const at = readMark.at;
    if (!at) return null;
    const after = messages.filter((m) => m.author_id !== meId && m.kind !== "system" && m.created_at > at);
    return after.length ? { firstId: after[0].id, count: after.length } : null;
  }, [messages, meId, readMark.at]);

  // Open at the band, not at the bottom — once per chat. The bottom-hold above
  // runs first in the same commit; this then moves the list to the band and
  // lets go of the bottom so a resize does not pull it back down.
  const bandShownFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!unread || bandShownFor.current === id || focus) return;
    const el = listRef.current;
    const band = document.getElementById(`unread-band-${instance}`);
    if (!el || !band) return;
    bandShownFor.current = id;
    el.scrollTop += band.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, [unread, id, focus, instance]);

  return (
    // `data-chat-page`: on a phone the conversation takes the whole screen and
    // sits on the keyboard (globals.css, "PHONE CHAT").
    <div data-chat-page="" className="relative flex min-h-0 flex-1 flex-col">
      {/* COMPACT (user 2026-11-04, the Pulse chat-header board): 44px, 12px
          margin, a 30px avatar and a 13.5px name, down from WhatsApp's 60px of
          2026-11-02. A direct chat no longer says "Direct message" under the name. */}
      {/* A CHANNEL'S HEADER AND TABS ARE ONE PIECE (user 2026-11-23, artifact
          "Pulse: Attached chat header", A): a 36px name row with no line under it,
          the tabs directly below. While selecting there are no tabs, and the
          action icons are 40px, so the row takes its full height and its line back. */}
      <header
        className={cn(
          "relative flex items-center pl-3 pr-2",
          chat
            ? "min-h-11 gap-2 py-1 shadow-[0_1px_0_rgba(0,0,0,.05)]"
            : selecting
              ? "min-h-11 gap-2 border-b border-border py-1"
              : "min-h-9 gap-1",
        )}
      >
        {selecting && (
          // Select messages: the header becomes ✕ · "N selected" over the chat's own.
          <div className="absolute inset-0 z-10 flex items-center gap-2 bg-surface pl-2 pr-2">
            <button
              type="button"
              onClick={stopSelecting}
              aria-label="Cancel selection"
              title="Cancel (Esc)"
              className="inline-flex h-8 w-8 items-center justify-center rounded-control text-foreground hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {holdSelect ? <ArrowLeft className="h-[18px] w-[18px]" aria-hidden /> : <X className="h-[18px] w-[18px]" aria-hidden />}
            </button>
            <span className={cn("font-semibold text-heading", holdSelect ? "min-w-0 flex-1 text-lg tabular-nums" : "text-[15px]")} aria-live="polite">
              {holdSelect ? picked.length : picked.length === 0 ? "Select messages" : `${picked.length} selected`}
            </span>
            {holdSelect && (
              // The phone's action bar (WhatsApp's ★ 🗑 ⧉ ↪ ⋮), in the header
              // the hold took over; the bottom toolbar stands down meanwhile.
              <div role="toolbar" aria-label="Selected messages" className="flex items-center">
                {[
                  ...(oneReplyable ? [{ label: "Reply", Icon: Reply, run: replyOne, off: false, fill: false }] : []),
                  ...(oneEditable ? [{ label: "Edit message", Icon: Pencil, run: editOne, off: false, fill: false }] : []),
                  { label: pickedAllSaved ? "Unsave" : "Save", Icon: Star, run: () => void saveSelected(), off: false, fill: pickedAllSaved },
                  // 🗑 only when every held message is one you may delete.
                  ...(pickedDeletable ? [{ label: "Delete", Icon: Trash2, run: () => setConfirmDeleteMany(true), off: false, fill: false }] : []),
                  { label: "Copy", Icon: Copy, run: () => void copySelected(), off: !picked.some((m) => m.body && !cardKind(m.body)), fill: false },
                  {
                    label: pickedHasCard ? "A poll or an event cannot be forwarded" : "Forward",
                    Icon: Forward,
                    run: () => setForwardOf(picked),
                    off: pickedHasCard,
                    fill: false,
                  },
                ].map(({ label, Icon, run, off, fill }) => (
                  // button-shape: exempt -- a 36×40 icon in the phone's selection header (36 wide so seven fit a 360px phone), the same box as the back arrow beside it
                  <button
                    key={label}
                    type="button"
                    onClick={run}
                    disabled={off}
                    aria-label={label}
                    title={label}
                    className="inline-flex h-10 w-9 items-center justify-center rounded-control text-foreground hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-35"
                  >
                    <Icon className={cn("h-5 w-5", fill && "fill-current")} aria-hidden />
                  </button>
                ))}
                {oneMenu.length > 0 && <DropdownMenu items={oneMenu} label="More" compact fit />}
              </div>
            )}
          </div>
        )}
        {/* Inside Pulse's frame (`data-pulse`, comms-shell.tsx) the sidebar is
            beside the conversation once the hub is wide, so the back arrow is
            for narrow screens only; a conversation opened from outside Pulse
            (a channel the person has not joined) keeps it always. */}
        {/* EVERY WAY OUT LANDS ON PULSE HOME (user 2026-11-21, artifact
            "Leaving a chat lands on Home", A) — a channel's arrow used to open
            the Channels page. On a phone /comms opens on its Home tab. */}
        <Link
          href="/comms"
          className={cn(
            "rounded-md p-2.5 text-muted-foreground hover:bg-surface-muted [@media(hover:hover)]:p-1.5",
            "group-data-[pulse]/pulse:@3xl/comms:hidden",
          )}
          aria-label="Back to Pulse Home"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        {announcement ? (
          <span
            aria-hidden
            className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,#1f9d6b_14%,var(--surface))] text-[#137a52] dark:text-[#6fdcaa]"
          >
            <Megaphone className="h-4 w-4" />
          </span>
        ) : chat ? (
          <WithPresence userId={otherId} size="md">
          <span
            aria-hidden
            style={avatarStyle(conversation.title)}
            className={cn("flex h-[30px] w-[30px] shrink-0 items-center justify-center overflow-hidden text-[11.5px] font-bold", AVATAR_TINT, chat === "group" ? "rounded-lg" : "rounded-full")}
          >
            {headerPhoto ? <PhotoImg src={headerPhoto} /> : chat === "group" && !conversation.name ? <Users className="h-4 w-4" /> : initials(conversation.title)}
          </span>
          </WithPresence>
        ) : conversation.kind === "channel" ? null : (
          // A channel's lock / # now sits inside its name box, below.
          <KindIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        {conversation.kind === "channel" && !announcement ? (
          // THE NAME ALONE, ON ONE LINE (user 2026-11-23, artifact "Pulse: Attached
          // chat header", A: "remove 5 member"). This withdraws 2026-11-14's grey
          // box and the count under the name; the faces beside it still carry the
          // number on a laptop. A community's name stays, since it is not elsewhere
          // in this row. The name still opens Channel info.
          // button-shape: exempt -- the header's title block, not an action button
          <button
            type="button"
            onClick={() => setDetailsOpen(true)}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-control px-1 py-1 text-left hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {conversation.visibility === "private" ? (
              <Lock className="h-3.5 w-3.5 shrink-0 text-foreground" strokeWidth={2.4} aria-label="Private" />
            ) : (
              <Hash className="h-3.5 w-3.5 shrink-0 text-foreground" strokeWidth={2.4} aria-hidden />
            )}
            <h1 className="min-w-0 text-[15px] font-bold leading-5 text-heading">
              <Truncated text={conversation.title.replace(/^#/, "")} />
            </h1>
            {conversation.community && (
              <span className="min-w-0 max-w-[45%] shrink text-[12.5px] leading-5 text-muted-foreground">
                <Truncated text={`· ${conversation.community.name}`} />
              </span>
            )}
          </button>
        ) : (
        <div className="min-w-0 flex-1">
          <h1 className="break-words text-[13.5px] font-semibold leading-snug text-heading">
            {announcement ? "Announcements" : conversation.kind === "channel" ? conversation.title.replace(/^#/, "") : conversation.title}
          </h1>
          {otherId && (
            // Online / Away / Offline under a direct chat's name (user 2026-11-12, option C).
            <p
              className={cn(
                "text-[11.5px] leading-tight",
                otherPresence === "online" ? "font-semibold text-[#1e8e3e] dark:text-[#4cc274]" : otherPresence === "away" ? "text-[#a86f00] dark:text-[#f0b35a]" : "text-muted-foreground",
              )}
            >
              {PRESENCE_WORD[otherPresence]}
            </p>
          )}
          {/* NO LINE UNDER A CHANNEL'S NAME (user 2026-11-06: "remove this 6
              member and raagam") — the member count and the topic tag are gone;
              both are still in ⋮ › Channel info, and the topic in the intro card.
              A community's channel keeps the line for its community link. */}
          {((conversation.kind !== "direct" && conversation.kind !== "channel") || !!conversation.community) && (
          <p className="break-words text-[11.5px] leading-tight text-muted-foreground">
            {/* 0775: a community's group or Announcements names its community, linked to it. */}
            {conversation.community && (
              <>
                <Link
                  href={`/comms/community/${conversation.community.id}`}
                  className="font-semibold text-[#137a52] hover:underline dark:text-[#6fdcaa]"
                >
                  {conversation.community.name}
                </Link>
                {" · "}
              </>
            )}
            {conversation.kind === "direct" || conversation.kind === "channel" ? null : subtitle}
          </p>
          )}
        </div>
        )}
        {!connected && (
          <span className="flex items-center gap-1 text-xs text-warning" role="status">
            <WifiOff className="h-3.5 w-3.5" aria-hidden /> Reconnecting…
          </span>
        )}
        {/* Option A of the "add members to a channel" board (user 2026-11-05):
            the member faces (→ Channel info) and 👤+ Add, for those who may add. */}
        {conversation.kind === "channel" && !announcement && (
          <ChannelHeaderPeople
            conversationId={conversation.id}
            channelName={conversation.title.replace(/^#/, "")}
            members={conversation.members}
            // Every member adds, public channels too (0939, user 2026-11-26).
            canAdd={!!abilities?.add_members && !conversation.is_archived}
            onOpenInfo={() => setDetailsOpen(true)}
          />
        )}
        {/* 🔔 NOTIFY YOU ABOUT… (user 2026-11-26, artifact "Pulse Channel Notify
            Menu"): All new posts · Just mentions · Mute and hide, for a member. */}
        {conversation.kind === "channel" && !announcement && me?.active && (
          <ChannelNotifyMenu
            conversationId={conversation.id}
            level={me.notify_level}
          />
        )}
        {/* 🔍 BESIDE THE ⋮ (user 2026-11-13, screenshots 100059 / 100441 and the
            artifact "Chat Header Search"): Search left the ⋮ menu for its own icon,
            reversing 2026-11-02's "no magnifier". It toggles the Search messages
            panel; one side panel at a time, so it closes an open thread. */}
        {/* button-shape: exempt -- a 32px header icon button, the same box as the ⋮ trigger beside it */}
        <button
          type="button"
          onClick={() => {
            if (searchOpen && chatTab === "messages") {
              setSearchOpen(false);
              return;
            }
            // Search reads messages, so from the Files tab it brings them back.
            setChatTab("messages");
            setThreadOf(null);
            setSearchOpen(true);
          }}
          aria-label="Search messages"
          aria-pressed={searchOpen}
          title="Search messages"
          className="inline-flex h-8 w-8 items-center justify-center rounded-control text-foreground hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary-soft aria-pressed:text-primary"
        >
          <Search className="h-[18px] w-[18px]" aria-hidden />
        </button>
        <DropdownMenu
          label="Menu"
          trigger={<MoreVertical className="h-[18px] w-[18px]" />}
          // Compact, and only as wide as "Mute notifications" (user 2026-11-04).
          compact
          fit
          triggerClassName="inline-flex h-8 w-8 items-center justify-center rounded-control text-foreground hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          items={chatMenu}
        />
      </header>

      {!selecting && (
        <div role="tablist" aria-label="Chat views" className="flex shrink-0 gap-0.5 border-b border-border bg-surface px-1">
          {(["messages", "files"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`chat-tab-${t}`}
              aria-selected={chatTab === t}
              onClick={() => setChatTab(t)}
              className={cn(
                // 32px on a laptop, 36px under a finger.
                "relative inline-flex min-h-9 items-center gap-1 px-3 text-[13px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:min-h-8",
                chatTab === t ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t === "messages" ? <MessageCircle className="h-3.5 w-3.5" aria-hidden /> : <FileText className="h-3.5 w-3.5" aria-hidden />}
              {t === "messages" ? "Messages" : "Files"}
              {/* The underline is its own bar, so nothing can thin or grey it. */}
              {chatTab === t && <span aria-hidden className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-(--primary)" />}
            </button>
          ))}
        </div>
      )}

      {/* PINNED STRIP (user 2026-11-04, the Pulse channel-page board): the newest
          pinned message among those loaded, in a thin bar under a channel's
          header. It opens the Pinned messages sheet, which lists every pin. */}
      {chatTab === "messages" && conversation.kind === "channel" && latestPin && (
        <button
          type="button"
          onClick={() => setPinnedOpen(true)}
          className="flex w-full items-center gap-2 border-b border-border bg-surface-muted px-3 py-1 text-left text-xs text-muted-foreground hover:bg-[color-mix(in_srgb,var(--surface-muted)_70%,var(--border))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Pin className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
          <span className="sr-only">Pinned: </span>
          <Truncated text={plainText(latestPin.body, names) || "Attachment"} className="min-w-0 flex-1 font-medium text-foreground" />
          {pinCount > 1 && <span className="shrink-0 tabular-nums">{pinCount} pinned</span>}
        </button>
      )}

      {/* The chat and, while 🔍 is on, Search messages beside it (over it on a
          narrow pane — chat-search-panel.tsx). The Files tab lies OVER all of it
          rather than replacing it: unmounting the chat would lose the scroll
          position and a half-typed message. `inert` keeps Tab out while covered. */}
      <div className="relative flex min-h-0 flex-1">
      <div inert={chatTab === "files"} className="relative flex min-h-0 min-w-0 flex-1">
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col",
          // THE WALL FOLLOWS THE THEME (user 2026-11-02): a 5% wash of
          // --primary, and the garment doodle as a mask over a --primary layer
          // (lib/comms/chat-wall.ts). It sits on this non-scrolling column, so
          // the drawings hold still while messages scroll; the message box and
          // quick replies carry their own surface over it.
          wall &&
            "relative isolate bg-[color-mix(in_srgb,var(--primary)_5%,var(--surface-muted))] before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:bg-primary before:opacity-[.11] before:content-[''] before:[-webkit-mask:var(--pulse-wall)_0_0/240px_240px_repeat] before:[mask:var(--pulse-wall)_0_0/240px_240px_repeat] dark:before:opacity-[.09]",
        )}
        style={wall ? ({ "--pulse-wall": CHAT_WALL_MASK } as CSSProperties) : undefined}
      >

      {/* The pull's signal at either end (use-rubber-band.ts). Zero-height and
          outside the scroller, so it adds nothing to the list's scroll height. */}
      <div className="relative h-0" aria-hidden>
        <span ref={startHintRef} className={cn("pointer-events-none absolute inset-x-0 z-10 mx-auto w-fit rounded-full border border-border bg-surface px-3 py-1 text-[12px] font-semibold text-muted-foreground opacity-0 shadow-sm", "top-2")}>Start of the chat</span>
      </div>
      <div
        ref={listRef}
        onScroll={onScroll}
        className={cn("scrollbar-pulse min-h-0 flex-1 overflow-y-auto py-3", wall && "@3xl/comms:px-[7%]")}
        role="log"
        aria-live="polite"
        aria-label={`Messages in ${conversation.title}`}
      >
      <div ref={bandRef}>
        {cursor ? (
          <div className="flex justify-center py-2">
            {olderError ? (
              <span className="flex items-center gap-2 text-xs text-danger">
                {olderError}
                <Button size="sm" variant="outline" onClick={() => { setOlderError(null); void loadOlder(); }}>
                  <RotateCw className="h-3.5 w-3.5" /> Retry
                </Button>
              </span>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => void loadOlder()} disabled={loadingOlder || jumping}>
                {(loadingOlder || jumping) && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Load earlier messages
              </Button>
            )}
          </div>
        ) : conversation.kind === "channel" ? (
          // A CHANNEL OPENS ON ONE LINE (user 2026-11-04, the Pulse channel-page
          // board), not the 2026-10-31 card: the header now carries the size,
          // department and topic, so this only marks the start of the feed.
          // The ✕ hides it for this visit; Join stays while the person is only
          // reading the channel (and the line cannot be hidden until they join).
          (introOpen || !me?.active) && (
            <section
              aria-label={`About ${conversation.title}`}
              className="mx-3 mb-1 mt-1 flex items-center gap-2.5 rounded-[10px] bg-surface px-2.5 py-2 text-[12.5px] text-muted-foreground shadow-[0_1px_.5px_rgba(11,20,26,.13)]"
            >
              <span
                aria-hidden
                style={avatarStyle(conversation.title)}
                className={cn("flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px]", AVATAR_TINT)}
              >
                <KindIcon className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1 break-words">
                This is the start of <b className="font-semibold text-foreground">{conversation.title.replace(/^#?/, "#")}</b>
                {(conversation.description ?? conversation.topic) && ` · ${conversation.description ?? conversation.topic}`}
              </span>
              {!me?.active && !conversation.is_archived && conversation.visibility === "public" ? (
                <Button size="sm" onClick={join} disabled={joining}>
                  {joining && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Join channel
                </Button>
              ) : (
                // button-shape: exempt -- a small ✕ chip that hides the intro line
                <button
                  type="button"
                  onClick={() => setIntroOpen(false)}
                  aria-label="Hide"
                  title="Hide"
                  className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
            </section>
          )
        ) : messages.length > 0 ? (
          <p className="flex justify-center py-3">
            <span className={cn("text-xs text-muted-foreground", chat && "rounded-full border border-border bg-surface px-3 py-1")}>
              This is the start of the conversation.
            </span>
          </p>
        ) : null}

        {messages.length === 0 && pending.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
            <p className="text-sm font-medium text-foreground">No messages yet</p>
            <p className="text-xs text-muted-foreground">
              {canPost ? "Start the conversation below." : "Nothing has been said here yet."}
            </p>
          </div>
        )}

        {timeline.map((row, i) => {
          const before = timeline[i - 1];
          const newDay = !before || dayKey(before.at) !== dayKey(row.at);
          const dayChip = newDay && wall && (
            // WhatsApp's day chip: 12.5px, 7.5px corners, 12px above; the
            // bubble below brings its own 12px.
            <div className="mt-2 flex justify-center px-3" role="separator">
              <span className="rounded-full border border-border bg-surface px-3 pb-[5px] pt-1 text-xs font-semibold leading-tight text-muted-foreground">{dayLabel(row.at)}</span>
            </div>
          );
          if (row.kind === "added") {
            return (
              <div key={row.key}>
                {dayChip}
                <div className="flex justify-center px-3 py-1">
                  {/* THE "ADDED" NOTE ON A LIGHT GRAY CHIP (user 2026-11-06, the
                      "added-chip" board, "Lightest #F8F9FA"): WhatsApp's system
                      note — 7.5px corners, a faint shadow, plain gray text, the
                      names not bold. The wall and the day chip are unchanged. */}
                  <p className="max-w-[80%] rounded-[7.5px] bg-[#f8f9fa] px-3 pb-1.5 pt-[5px] text-center text-[12.5px] leading-tight text-[#54656f] shadow-[0_1px_.5px_rgba(11,20,26,.13)] dark:bg-surface dark:text-muted-foreground">
                    <b className="font-normal">{row.by}</b> added{" "}
                    {row.who.map((w, k) => (
                      <span key={k}>
                        {k > 0 && (k === row.who.length - 1 ? " and " : ", ")}
                        <b className="font-normal">{w}</b>
                      </span>
                    ))}
                  </p>
                </div>
              </div>
            );
          }
          const m = row.m;
          // A note between two messages breaks the run, as a new sender does.
          const prev = before?.kind === "msg" ? before.m : undefined;
          return (
            <div key={m.id}>
              {newDay && wall ? (
                dayChip
              ) : newDay && (
                // The day pill opens "Jump to…" (jump-to-date.tsx); `data-day` is
                // what jumpToDay scrolls to.
                <div className="my-2 flex items-center gap-2.5 px-3" data-day={isoDay(new Date(m.created_at))}>
                  <span className="h-px flex-1 bg-border" role="separator" />
                  <JumpToDayPill label={dayLabel(m.created_at)} onJump={(t) => void jumpToDay(t)} />
                  <span className="h-px flex-1 bg-border" role="separator" />
                </div>
              )}
              {unread?.firstId === m.id && (
                <div id={`unread-band-${instance}`} className="my-2 flex justify-center bg-surface-muted/80 py-1.5" role="separator">
                  <span className="rounded-full bg-surface px-3 pb-[5px] pt-1 text-xs font-semibold leading-tight text-muted-foreground shadow-[0_1px_.5px_rgba(11,20,26,.13)]">
                    {unread.count} unread message{unread.count === 1 ? "" : "s"}
                  </span>
                </div>
              )}
              {(() => {
                const item = (
                  <MessageItem
                    message={m}
                    memberIds={memberIds}
                    members={conversation.members}
                    bubble={bubble}
                    grouped={!newDay && !!prev && grouped(m, prev)}
                    names={names}
                    meId={meId}
                    canAct={canPost}
                    actions={actions}
                    highlight={m.id === flashId}
                    seen={isSeen(m)}
                    editRequest={editAsk?.id === m.id ? editAsk.n : 0}
                    selecting={selecting}
                  />
                );
                // THE SAME TWO WRAPPERS ALWAYS (user 2026-11-23, artifact "Pulse:
                // iPhone long press", option A). They used to appear only while
                // selecting, so a long press changed the tree and React rebuilt
                // EVERY message: photos restarted empty, the chat's height
                // changed, and iPhone lost the reading position. At rest both
                // are `contents`, so they draw nothing.
                const can = selectable(m);
                const on = !!selected?.has(m.id);
                // One message held on a phone: the six quick reactions float over it.
                const reactBar = holdSelect && on && picked.length === 1 && canPost;
                // While selecting, the whole row is one tick box: a click or
                // Space / Enter toggles it, and the message's own buttons are
                // `inert` so nothing else reacts.
                return (
                  <div
                    role={selecting ? "checkbox" : undefined}
                    aria-checked={selecting ? on : undefined}
                    aria-disabled={selecting ? !can : undefined}
                    aria-label={selecting ? `${m.author_id === meId ? "Your" : `${m.author_name ?? "Former user"}'s`} message, ${fmtDateTime(m.created_at)}` : undefined}
                    tabIndex={selecting ? (can ? 0 : -1) : undefined}
                    onClick={selecting ? () => toggleSelect(m) : undefined}
                    onKeyDown={
                      selecting
                        ? (e) => {
                            if (e.key === " " || e.key === "Enter") {
                              e.preventDefault();
                              toggleSelect(m);
                            }
                          }
                        : undefined
                    }
                    className={cn(
                      !selecting && "contents",
                      selecting && "relative flex select-none items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      // Held on a phone: no tick boxes, the whole row tints.
                      selecting && !holdSelect && "rounded-md pl-2",
                      selecting && (can ? "cursor-pointer" : !holdSelect && "cursor-not-allowed opacity-60"),
                      on && "bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]",
                    )}
                  >
                    {selecting && !holdSelect && (
                      <span
                        aria-hidden
                        className={cn(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded border-2",
                          on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/60 bg-surface",
                          !can && "invisible",
                        )}
                      >
                        {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                      </span>
                    )}
                    {reactBar && (
                      <div
                        ref={keepInside}
                        role="group"
                        aria-label="React"
                        onClick={(e) => e.stopPropagation()}
                        className={cn(
                          "absolute bottom-full z-20 mb-1 flex gap-0.5 rounded-full bg-surface px-1.5 py-1 shadow-xl",
                          m.author_id === meId ? "right-3" : "left-3",
                        )}
                      >
                        {QUICK_REACTIONS.map((e) => {
                          const wearing = m.reactions.some((r) => r.emoji === e && r.mine);
                          return (
                            // button-shape: exempt -- one emoji in the held message's quick-reaction bar, a glyph in a circle
                            <button
                              key={e}
                              type="button"
                              aria-label={`${wearing ? "Remove" : "React with"} ${emojiName(e)}`}
                              onClick={() => {
                                stopSelecting();
                                void actions.onReact!(m, e, !wearing);
                              }}
                              className={cn("flex h-9 w-9 items-center justify-center rounded-full text-[22px] active:scale-125", wearing && "bg-primary-soft")}
                            >
                              {e}
                            </button>
                          );
                        })}
                        {/* button-shape: exempt -- the ＋ that opens the full emoji list from the held message's bar, as on a laptop */}
                        <button
                          type="button"
                          aria-label="More emoji"
                          aria-expanded={!!moreReact}
                          onClick={(ev) => {
                            const btn = ev.currentTarget;
                            setMoreReact((cur) => (cur ? null : btn));
                          }}
                          className="ml-0.5 flex h-9 w-9 items-center justify-center rounded-full bg-surface-muted text-xl text-muted-foreground active:scale-110"
                        >
                          +
                        </button>
                      </div>
                    )}
                    {reactBar && moreReact && (
                      // `contents`: the picker hangs off the row, as the bar does; the
                      // wrapper only keeps its taps from ticking the row underneath.
                      <div className="contents" onClick={(e) => e.stopPropagation()}>
                        <EmojiPicker
                          anchor={moreReact}
                          onClose={() => setMoreReact(null)}
                          onPick={(e) => {
                            const wearing = m.reactions.some((r) => r.emoji === e && r.mine);
                            stopSelecting();
                            void actions.onReact!(m, e, !wearing);
                          }}
                        />
                      </div>
                    )}
                    <div inert={selecting} className={selecting ? "min-w-0 flex-1" : "contents"}>
                      {item}
                    </div>
                  </div>
                );
              })()}
            </div>
          );
        })}

        {pending
          .filter((p) => !(p.status === "sent" && messages.some((m) => m.id === p.server_id)))
          .map((p) => (
            <div key={p.client_id} className="flex gap-3 px-3 py-1 opacity-80">
              <div className="w-8 shrink-0" />
              <div className="min-w-0 flex-1">
                {p.quote && (
                  <p className="mb-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Reply className="h-3 w-3" aria-hidden /> Replying to {p.quote.author_id === meId ? "yourself" : (p.quote.author_name ?? "Former user")}
                  </p>
                )}
                {p.body && <MessageBody body={p.body} names={names} meId={meId} />}
                {p.attachments.length > 0 && (
                  <p className="text-xs text-muted-foreground">{p.attachments.map((a) => a.file_name).join(", ")}</p>
                )}
                {p.status === "failed" ? (
                  <p className="flex flex-wrap items-center gap-2 text-xs text-danger" role="alert">
                    Not sent — {p.error}
                    <button type="button" className="font-semibold underline" onClick={() => void deliver(p)}>
                      Retry
                    </button>
                    <button
                      type="button"
                      className="font-semibold underline"
                      onClick={() => setPending((x) => x.filter((y) => y.client_id !== p.client_id))}
                    >
                      Discard
                    </button>
                  </p>
                ) : (
                  <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    {p.status === "sending" && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                    {p.status === "sending" ? "Sending…" : "Sent"}
                  </p>
                )}
              </div>
            </div>
          ))}

        {focusNote && (
          <p className="py-2 text-center text-xs text-muted-foreground" role="status">
            {focusNote}
          </p>
        )}
        {liveError && (
          <p className="flex items-center justify-center gap-2 py-2 text-xs text-danger" role="alert">
            {liveError}
            <button type="button" className="font-semibold underline" onClick={() => void refreshLatest()}>
              Retry
            </button>
          </p>
        )}
      </div>
      </div>
      <div className="relative h-0" aria-hidden>
        <span ref={endHintRef} className={cn("pointer-events-none absolute inset-x-0 z-10 mx-auto w-fit rounded-full border border-border bg-surface px-3 py-1 text-[12px] font-semibold text-muted-foreground opacity-0 shadow-sm", "bottom-2")}>No more messages</span>
      </div>

      {selecting && !holdSelect && (
        <div role="toolbar" aria-label="Selected messages" className="flex min-h-[52px] items-center gap-1 border-t border-border bg-surface px-3 py-1.5">
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-heading">
            {picked.length === 0 ? "Tap messages to select" : `${picked.length} selected`}
          </span>
          <Button variant="ghost" onClick={() => void copySelected()} disabled={!picked.some((m) => m.body && !cardKind(m.body))} aria-label="Copy" title="Copy">
            <Copy aria-hidden /> <span className="max-sm:hidden">Copy</span>
          </Button>
          <Button
            variant="ghost"
            onClick={() => setForwardOf(picked)}
            disabled={picked.length === 0 || pickedHasCard}
            aria-label="Forward"
            title={pickedHasCard ? "A poll or an event cannot be forwarded" : "Forward"}
          >
            <Forward aria-hidden /> <span className="max-sm:hidden">Forward</span>
          </Button>
          <Button variant="ghost" onClick={() => void saveSelected()} disabled={picked.length === 0} aria-label="Save" title="Save">
            <Bookmark aria-hidden /> <span className="max-sm:hidden">Save</span>
          </Button>
          <Button
            variant="ghost"
            onClick={() => setConfirmDeleteMany(true)}
            disabled={!pickedDeletable}
            aria-label="Delete"
            title={picked.length > 0 && !pickedDeletable ? "Only your own messages can be deleted" : "Delete"}
            className="text-danger"
          >
            <Trash2 aria-hidden /> <span className="max-sm:hidden">Delete</span>
          </Button>
        </div>
      )}
      <div className={cn(selecting && "hidden")}>
      {canWrite && chat && (
        <QuickReplies
          conversationId={id}
          lastId={messages[messages.length - 1]?.id ?? null}
          // A reply still sending counts as the last word being mine, so the
          // pills go the moment one is clicked.
          lastIsMine={messages[messages.length - 1]?.author_id === meId || pending.length > 0}
          lastBody={messages[messages.length - 1]?.body ?? ""}
          // A PILL SENDS AT ONCE (user 2026-11-13, artifact "Pulse Quick Replies"):
          // it used to fill the box. It goes through the same send as the box.
          onPick={(text) => void send(text, [])}
        />
      )}
      {canWrite ? (
        <Composer
          key={id}
          conversationId={id}
          members={conversation.members}
          meId={meId}
          placeholder={`Message ${conversation.title}`}
          onSend={send}
          focusKey={quoteFocus}
          header={
            quoteOf ? (
              <div className="mb-1.5 flex items-start gap-2 rounded-lg border-l-[3px] border-primary bg-primary/10 px-2.5 py-1.5" role="status" aria-label="Replying to a message">
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-semibold leading-4 text-primary">
                    {quoteOf.author_id === meId ? "You" : (quoteOf.author_name ?? "Former user")}
                  </p>
                  {/* truncate-reveal: exempt -- the quoted message itself is on screen above */}
                  <p className="line-clamp-2 text-[12.5px] leading-[17px] text-muted-foreground">
                    {plainText(quoteOf.body, names).replace(/\s+/g, " ").trim() ||
                      (quoteOf.attachments[0] ? `📎 ${quoteOf.attachments[0].file_name}` : "Message")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuoteOf(null)}
                  aria-label="Cancel reply"
                  title="Cancel reply"
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-surface-muted hover:text-foreground"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
            ) : null
          }
          onPosted={() => {
            stick.current = true;
            void refreshLatest();
          }}
          autoFocus
          // The compact typing bar in every conversation, channels included (user 2026-11-02, mockup)
          chat
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-muted px-4 py-3 text-sm">
          <span className="text-muted-foreground">
            {conversation.is_archived
              ? "This conversation is archived. It can be read but not added to."
              : announcement && canPost
                ? "Only community admins can send messages."
              : me && !me.active
                ? "You are no longer in this conversation. You can still read what was said while you were."
                : conversation.kind === "channel" && conversation.visibility === "public"
                  ? `You are previewing ${conversation.title}. Join to post, react or pin.`
                  : "You cannot post here."}
          </span>
          {!conversation.is_archived && conversation.kind === "channel" && conversation.visibility === "public" && !me?.active && (
            <Button size="sm" onClick={join} disabled={joining}>
              {joining && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Join channel
            </Button>
          )}
        </div>
      )}
      </div>

      </div>
      {searchOpen && (
        <ChatSearchPanel
          conversationId={id}
          names={names}
          onClose={() => setSearchOpen(false)}
          onPick={(m) => void jumpTo(m)}
        />
      )}
      {/* The thread docks here too, beside the chat (thread-panel.tsx). */}
      <ThreadPanel
        parent={threadOf}
        version={threadVersion}
        conversation={conversation}
        names={names}
        meId={meId}
        canPost={canWrite}
        onClose={() => {
          setThreadOf(null);
          setThreadFlash(null);
        }}
        onChanged={() => void refreshLatest()}
        highlightId={threadFlash ?? (focus?.threadParentId ? focus.messageId : null)}
        onOpenFile={(a) => void openFile(a)}
        bubble={chat ?? "group"}
        mayDelete={mayDelete}
      />
      </div>
      {chatTab === "files" && (
        <div role="tabpanel" aria-labelledby="chat-tab-files" className="absolute inset-0 z-40">
          <ChatFiles
            conversationId={id}
            refreshKey={messages[messages.length - 1]?.id ?? null}
            dayLabel={dayLabel}
            onShowInChat={(f) => {
              setChatTab("messages");
              void jumpTo({ id: f.message_id, parent_id: f.message_parent_id });
            }}
            onOpenFile={(f) => void openFile(f)}
          />
        </div>
      )}
      </div>

      {shareAgain && (
        <button
          type="button"
          onClick={() => void shareMsg(shareAgain)}
          aria-label="Message is ready, share it"
          title="Share"
          className="fixed bottom-24 right-4 z-40 flex h-9 w-9 items-center justify-center rounded-control bg-success-solid text-white shadow-lg hover:bg-success-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Share2 className="h-4 w-4" aria-hidden />
        </button>
      )}

      <ReminderSheet messageId={remindOf} onClose={() => setRemindOf(null)} />

      <ForwardSheet
        messages={forwardOf}
        onClose={() => {
          // A forward from Select messages ends the selection, sent or not.
          if (forwardOf.length > 1 || selecting) stopSelecting();
          setForwardOf([]);
          void refreshLatest();
        }}
      />
      <MessageInfoSheet message={infoOf} conversation={conversation} meId={meId} names={names} onClose={() => setInfoOf(null)} />
      <PinnedSheet
        open={pinnedOpen}
        conversationId={id}
        names={names}
        meId={meId}
        onClose={() => setPinnedOpen(false)}
        onOpenFile={(a) => void openFile(a)}
      />
      {conversation.kind === "channel" && abilities ? (
        <ChannelDetailsSheet
          open={detailsOpen}
          conversation={conversation}
          abilities={abilities}
          meId={meId}
          onClose={() => {
            setDetailsOpen(false);
            setVisStart(false);
          }}
          startPanel={visStart ? "visibility" : undefined}
          onSearch={() => {
            setThreadOf(null);
            setSearchOpen(true);
          }}
          onPinned={() => setPinnedOpen(true)}
        />
      ) : (
        <DetailsSheet
          open={detailsOpen}
          conversation={conversation}
          meId={meId}
          onClose={() => setDetailsOpen(false)}
          onSearch={() => {
            setThreadOf(null);
            setSearchOpen(true);
          }}
        />
      )}
      <PulseConfirm
        open={confirmLeave}
        title={`Leave ${conversation.title}?`}
        confirmLabel={conversation.kind === "channel" ? "Leave channel" : "Leave group"}
        isPending={menuBusy}
        onCancel={() => setConfirmLeave(false)}
        onConfirm={() =>
          startMenu(async () => {
            const r = await leaveConversation(id);
            setConfirmLeave(false);
            if (!r.ok) return toastError(r.error);
            router.push("/comms");
            router.refresh();
          })
        }
      />
      <PulseConfirm
        open={confirmClear}
        title="Clear this chat?"
        confirmLabel="Clear chat"
        isPending={menuBusy}
        onCancel={() => setConfirmClear(false)}
        onConfirm={() =>
          startMenu(async () => {
            const r = await clearChatForMe(id);
            setConfirmClear(false);
            if (!r.ok) return toastError(r.error);
            setThreadOf(null);
            setMessages([]);
            router.refresh();
          })
        }
      />
      <DeleteMessageDialog
        open={confirmDeleteMany && picked.length > 0}
        count={picked.length}
        canEveryone={picked.length > 0 && picked.every(mayDelete)}
        onEveryone={() => void deleteSelected(true)}
        onForMe={() => void deleteSelected(false)}
        onCancel={() => setConfirmDeleteMany(false)}
      />
      <DeleteMessageDialog
        open={!!confirmDelete}
        canEveryone={!!confirmDelete && mayDelete(confirmDelete)}
        onEveryone={() => void doDelete()}
        onForMe={() => void doHide()}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * A chat's day pill: Today, Yesterday, the WEEKDAY for the rest of the last
 * week (user 2026-11-30, artifact "Pulse Day And Unread": "Saturday", as the
 * phone chat apps do), else the date (DD/MM/YYYY). A weekday is only ever used
 * for 2–6 days back, so it can never name two different days.
 */
function dayLabel(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const today = new Date();
  if (dayKey(iso) === dayKey(today.toISOString())) return "Today";
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const back = Math.round((startOf(today) - startOf(d)) / 86_400_000);
  if (back === 1) return "Yesterday";
  if (back >= 2 && back <= 6) return WEEKDAYS[d.getDay()];
  return fmtDate(iso);
}

/**
 * One-tap replies above the box in a direct or group chat (the Pulse redesign,
 * 2026-10-29). Each sends exactly its words through the same send as typing —
 * so it is queued, retried and shown the same way.
 */
function QuickReplies({
  conversationId,
  lastId,
  lastIsMine,
  lastBody,
  onPick,
}: {
  conversationId: string;
  lastId: string | null;
  lastIsMine: boolean;
  /** The last message's text — the offline rules answer it at once. */
  lastBody: string;
  onPick: (text: string) => void;
}) {
  // SMART REPLIES (user 2026-11-02): relevant to the last message, fetched when
  // it changes. Since 2026-11-13 a chip SENDS its words at once (it used to fill
  // the box), and at most three are shown, compact, above the type bar.
  const [smart, setSmart] = useState<{ id: string | null; replies: string[] }>({ id: null, replies: [] });
  useEffect(() => {
    if (!lastId || lastIsMine) return;
    let live = true;
    void suggestReplies(conversationId).then((r) => live && setSmart({ id: lastId, replies: r.replies }));
    return () => {
      live = false;
    };
  }, [conversationId, lastId, lastIsMine]);
  // Every incoming message has chips (user 2026-11-03): the offline rules answer at
  // once, the Claude-written set replaces them when it arrives. None while the last
  // word is mine.
  const shown = (lastIsMine ? [] : smart.id === lastId && smart.replies.length > 0 ? smart.replies : ruleReplies(lastBody)).slice(0, 3);
  if (shown.length === 0) return null;
  return (
    // One row that scrolls sideways on a phone: wrapped, the four pills took
    // three lines of the little height left above the keyboard.
    <div
      className="flex flex-wrap gap-1.5 border-t border-border bg-surface px-2 pt-1.5 max-md:flex-nowrap max-md:overflow-x-auto max-md:[scrollbar-width:none]"
      role="group"
      aria-label="Quick replies"
    >
      {shown.map((t) => (
        // button-shape: exempt -- a quick-reply pill in the Pulse redesign (user 2026-10-29), a suggestion chip rather than an action button
        <button
          key={t}
          type="button"
          onClick={() => onPick(t)}
          onMouseDown={(e) => e.preventDefault()}
          aria-label={`Send "${t}"`}
          className="h-[26px] shrink-0 whitespace-nowrap rounded-full border border-border bg-surface px-[11px] text-[12px] font-semibold text-primary hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t}
        </button>
      ))}
    </div>
  );
}
