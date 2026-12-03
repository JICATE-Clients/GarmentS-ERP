"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAppUser } from "@/lib/auth/permission-context";
import { useCreateIntent } from "@/lib/use-create-intent";
import type { ChannelListing, CommunitySummary, ConversationSummary } from "@/lib/comms/types";
import { Plus } from "lucide-react";
import { rememberPulsePlace } from "@/lib/comms/analytics-back";
import { startDraftSync } from "@/lib/comms/drafts";
import { startOutbox } from "@/lib/comms/outbox";
import { cn } from "@/lib/utils";
import { ConversationList } from "./conversation-list";
import { NewChatPanel, type NewChatMode } from "./new-chat-panel";
import { NewConversationSheet } from "./new-conversation-sheet";
import { PhotosProvider } from "./person-photo";
import { ShareSetupStrip } from "@/components/pwa/share-setup-strip";
import { READ_SYNC_EVENT } from "./read-sync";
import { loadChatOpen, loadMyChats } from "@/lib/comms/live-reads";
import { useQueryClient } from "@tanstack/react-query";
import { readChat, writeChat } from "@/lib/comms/chat-cache";
import dynamic from "next/dynamic";

/*
 * THE CHAT VIEW LOADS WHEN IT IS NEEDED, NOT WITH THE LIST (2026-11-30, user: "in mobile
 * it's taking much to load"). Measured on the production build: a first visit to Pulse
 * downloads ~731 KB of JavaScript, and 75 KB of it is the rich-text editor (TipTap /
 * ProseMirror) — pulled onto the chat LIST through this one import, used only to draw a
 * chat kept in memory. Loaded on demand, the list no longer carries the editor; it is
 * fetched quietly a moment after Pulse opens (the chat warm-up below), so switching to
 * a chat in memory does not wait for it. The chat page (/comms/c/[id]) imports the view
 * itself, so opening a chat directly is unchanged.
 */
const loadConversationView = () => import("./conversation-view");
const ConversationView = dynamic(() => loadConversationView().then((m) => m.ConversationView), {
  loading: () => <p className="m-auto text-sm text-muted-foreground" aria-busy="true">Loading…</p>,
});
import { LIST_REFRESH_EVENT } from "@/lib/comms/list-refresh";
import { rememberPlace } from "@/lib/comms/recent";
import { knownNames, mentionsUser, patchChatList, patchChatRead, type IncomingMessage } from "@/lib/comms/list-patch";
import { LiveChatsContext } from "./live-chats";
import { listenForMessages } from "@/lib/comms/message-feed";
import type { MyFavorite } from "@/lib/favorites/service";

/** The chat on screen, from the address (its uuid). */
const OPEN_CHAT = /^\/comms\/c\/([0-9a-f-]{36})/i;

/**
 * ## PULSE IS TWO PANES (user 2026-10-29, "apply this design … in the same way")
 *
 * On Pulse — /comms and any conversation the person is in (direct, group or
 * channel) — the dark Pulse sidebar (conversation-list.tsx) stands beside the
 * open conversation once the hub is wide enough (`@3xl/comms`, 768px), the
 * Slack-style screen the user chose (2026-10-29). This brings back the list
 * panel 2026-10-26 removed, for Pulse only; the Channels browser, Search,
 * Saved and the rest keep the single full-width view described below. Narrower than that it
 * is one pane at a time: /comms shows the list, a chat shows the chat (with
 * its back arrow). The list's data is the layout's own listMyConversations()
 * read, so a realtime refresh updates both panes at once.
 *
 * The Communication Hub frame: the open view, full width. There is no list
 * panel beside it (user 2026-10-26, "remove this") — the sidebar's Huddle group
 * is the hub's navigation, Chats (/comms) lists the person's conversations and
 * Channels lists channels.
 *
 * `data-focus-scope="off"`: this is a chat surface, not a form. The global
 * Enter-advances / arrows-move contract stays out of it, so the message box can
 * own Enter (see composer.tsx).
 *
 * ## THE LISTS STAY CURRENT WITHOUT A SUBSCRIPTION PER CONVERSATION
 *
 * One Realtime listener on `comm_messages` INSERT, unfiltered — Supabase
 * applies the table's SELECT policy per subscriber, so it delivers only rows
 * this person may read. A tab returning to view or the network coming back
 * re-reads the list, which is what covers an event missed while disconnected.
 *
 * THE ROW, NOT THE LIST (2026-11-30, "Pulse speed"). A new message used to
 * re-read the whole list in every open Pulse tab. It now patches the one row
 * in the browser from the Realtime row itself (lib/comms/list-patch.ts — the
 * database's own counting rules, with vectors in scripts/check-list-patch.mts),
 * and re-reads only where a patch cannot be exact, plus one confirming re-read
 * at most every 30 s while messages keep coming.
 *
 * THE LIST ALONE, NOT THE ROUTE (2026-11-24, artifact "Make Pulse fast",
 * change 1). That re-read used to be `router.refresh()`: every message anyone
 * sent re-ran the whole Pulse layout and the open page on every open Pulse —
 * about ten database reads per message, per person — and the list flickered.
 * On the chat list and in a chat, where nothing else on screen depends on a
 * new message (the open chat fetches its own), only `loadMyChats()` runs now
 * and its answer replaces the list in place. A fresh `chats` prop from any
 * later full refresh still wins.
 *
 * NO ROUTE REFRESH ON THE OTHER PAGES EITHER (2026-11-30). They kept
 * `router.refresh()` because they "show message-derived data of their own" —
 * checked page by page, only two do: Home, whose feed is built from this same
 * list (it now reads the live list, components/comms/live-chats.tsx), and
 * Mentions, which is refreshed only for a message that mentions the reader.
 * Saved, Search, People, Channels, Reminders, Notifications, Files and the
 * community pages show nothing a new message changes.
 *
 * `top` is the workspace bar (0750), drawn by the server layout above every view.
 */
/** One Pulse pane. Flat since 2026-11-05 (user: "card mari irukkathalma
 *  remove pannu") — no corners, no shadow; a hairline divides the two. */
const PANE = "min-h-0 min-w-0 flex-col overflow-hidden";

export function CommsShell({
  children,
  top,
  chats,
  communities,
  photos,
  channelPhotos,
  favorites,
  joinChannels = null,
  analytics = false,
  canCreateChannel = false,
}: {
  children: ReactNode;
  /** Public channels the caller has not joined, read with the page so the
   *  list's join block is there from the first frame; null = not read. */
  joinChannels?: ChannelListing[] | null;
  /** 0874: a Super Admin, or someone a Super Admin allowed — Create a channel
   *  and Create new section are offered only then (lib/comms/channel-creators.ts). */
  canCreateChannel?: boolean;
  /** 0857: a workspace owner / admin — the list shows the Analytics shortcut. */
  analytics?: boolean;
  top?: ReactNode;
  /** The person's Home Favourites, for the strip atop Pulse's list. */
  favorites?: MyFavorite[];
  /** The caller's conversations, for Pulse's list pane. */
  chats?: ConversationSummary[];
  /** 0775: the caller's communities; null before 0775 is applied. */
  communities?: CommunitySummary[] | null;
  /** userId → HR photo URL (lib/comms/photos.ts). */
  photos?: Record<string, string>;
  /** 0839: conversationId → channel photo URL. */
  channelPhotos?: Record<string, string>;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const user = useAppUser();
  const [composing, setComposing] = useState(false);
  // The list as last read — from the layout, or from loadMyChats() since.
  const [liveChats, setLiveChats] = useState(chats);
  const [chatsProp, setChatsProp] = useState(chats);
  if (chats !== chatsProp) {
    setChatsProp(chats);
    setLiveChats(chats);
  }
  // The list and the address as they are NOW, for the Realtime handlers below
  // (they run outside render). Written eagerly where the list is replaced, so a
  // burst of messages patches one row after another, never the same stale copy.
  const chatsRef = useRef<ConversationSummary[]>(liveChats ?? chats ?? []);
  const pathRef = useRef(pathname);
  useEffect(() => {
    chatsRef.current = liveChats ?? chats ?? [];
    pathRef.current = pathname;
  }, [liveChats, chats, pathname]);
  // Analytics' "← Back" returns here (lib/comms/analytics-back.ts).
  useEffect(() => rememberPulsePlace(pathname), [pathname]);
  // Drafts (lib/comms/drafts.ts, 0875): whose drafts the list marks, the
  // server's copy pulled in, and anything unsynced sent on leaving the page.
  useEffect(() => startDraftSync(user.id), [user.id]);
  // Messages not sent yet (lib/comms/outbox.ts): load this device's and send them.
  useEffect(() => startOutbox(user.id), [user.id]);
  // Chats' New button and the mobile ＋ (SECTION_ACTIONS "/comms") both land
  // as ?new=1, so the one sheet lives here on every hub route.
  // `a=group` (the Groups heading's ⋮ ▸ New group, user 2026-11-05) opens
  // the sheet straight in group mode. Read from the live URL: the intent runs
  // before it strips `new` and `a`.
  const [composeGroup, setComposeGroup] = useState(false);
  // WhatsApp's New chat (user 2026-11-12): where the chat list is on screen,
  // ?new=1 slides the New chat panel in over it instead of opening the sheet.
  // The sheet stays for the hub views that show no list (Channels, Search …).
  const [newChat, setNewChat] = useState<NewChatMode | null>(null);
  /* PHONE: THE LIST FIRST (user 2026-11-21, artifact "Pulse – Phone start
     screen", option A — it replaces the same morning's "Phone Pulse without
     tabs", which opened on Home). On a narrow frame /comms is the chat list:
     opening Pulse and Back from any chat or channel land there, as WhatsApp
     does. Shortcuts ▸ Home opens the feed at /comms/home, with its own ← to the
     list. The New chat panel slides over the list, so it brings the list
     forward from Home too. Wide, both panes show as before. */
  const phoneList = pathname === "/comms" || newChat !== null;
  useCreateIntent(() => {
    const group = new URLSearchParams(window.location.search).get("a") === "group";
    if (chats && window.location.pathname === "/comms") {
      setNewChat(group ? "group" : "direct");
      return;
    }
    setComposeGroup(group);
    setComposing(true);
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let mentionsTimer: ReturnType<typeof setTimeout> | undefined;
    let lastSettle = 0;
    let dropped = false;
    let seq = 0;
    const show = (next: ConversationSummary[]) => {
      chatsRef.current = next;
      setLiveChats(next);
    };
    // The whole list, read again — only when a patch cannot be exact.
    const reread = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Only the newest answer lands: a slow read never overwrites a newer one.
        const mine = ++seq;
        void loadMyChats().then((r) => {
          if (r.ok && mine === seq) show(r.chats);
        });
      }, 300);
    };
    // A patched list is confirmed by ONE re-read once things settle — at most
    // every 30 s however busy Pulse is — which is what corrects the one field a
    // message row cannot tell us (a file attached beside text).
    const confirmLater = () => {
      if (settle) return;
      settle = setTimeout(() => {
        settle = undefined;
        lastSettle = Date.now();
        reread();
      }, Math.max(5_000, lastSettle + 30_000 - Date.now()));
    };
    const onInsert = (row: IncomingMessage) => {
      // Mentions is the one other Pulse page a message changes, and only a
      // message that mentions the reader.
      if (pathRef.current.startsWith("/comms/mentions") && mentionsUser(row, user.id)) {
        clearTimeout(mentionsTimer);
        mentionsTimer = setTimeout(() => router.refresh(), 300);
      }
      const visible = document.visibilityState === "visible";
      const open = visible ? (OPEN_CHAT.exec(pathRef.current)?.[1]?.toLowerCase() ?? null) : null;
      const names = knownNames(chatsRef.current);
      if (user.fullName) names.set(user.id, user.fullName);
      const next = patchChatList(chatsRef.current, row, user.id, names, open);
      if (next === null) return reread();
      if (next !== chatsRef.current) {
        show(next);
        confirmLater();
      }
    };
    // 0871: a read marker on any device of this person. Read past the newest
    // message → the row's count is 0, patched; anything else is re-read.
    const onRead = (e: Event) => {
      const d = (e as CustomEvent<{ conversation_id?: string | null; last_read_at?: string | null } | null>).detail;
      const next = patchChatRead(chatsRef.current, d?.conversation_id ?? null, d?.last_read_at ?? null);
      if (next === null) reread();
      else if (next !== chatsRef.current) show(next);
    };
    // The tab's ONE new-message listener, shared with the app badge
    // (lib/comms/message-feed.ts) — not a second subscription of our own.
    const stopFeed = listenForMessages(user.id, {
      onMessage: onInsert,
      onStatus: (status) => {
        if (status === "live") {
          if (dropped) reread(); // back after a drop: catch up on what was missed
          dropped = false;
        } else dropped = true;
      },
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") reread();
    };
    window.addEventListener("online", reread);
    window.addEventListener(READ_SYNC_EVENT, onRead);
    // A Pulse screen saying only the list's rows changed (lib/comms/list-refresh.ts).
    window.addEventListener(LIST_REFRESH_EVENT, reread);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      clearTimeout(settle);
      clearTimeout(mentionsTimer);
      window.removeEventListener("online", reread);
      window.removeEventListener(READ_SYNC_EVENT, onRead);
      window.removeEventListener(LIST_REFRESH_EVENT, reread);
      document.removeEventListener("visibilitychange", onVisible);
      stopFeed();
    };
  }, [router, user.id, user.fullName]);

  /* ═══ SLACK-SPEED SWITCHING (2026-11-28, "make Pulse as fast as Slack") ═══
     1. WARM AHEAD OF THE CLICK. A moment after Pulse opens, the first eight chats of
        the list are read into memory (lib/comms/chat-cache.ts) two at a time, and
        any chat row the pointer or keyboard reaches is read too. Each read is the
        chat page's own (`/api/comms/live?op=open`, RLS as on the page).
     2. SWITCH IN THE BROWSER. A plain click on a chat that is in memory does not
        navigate: the address bar moves (`history.pushState`, which Next follows —
        usePathname updates) and this pane draws the chat from memory at once, then
        reads its latest page behind it (`syncOnMount`). A chat not in memory, a
        click with a modifier key, or any link with more than the chat's address
        (?m= to a message) navigates exactly as before.
     3. ONLY ADDRESSES SWITCHED HERE ARE DRAWN FROM MEMORY (`inBrowser`). Back /
        Forward over such an entry restore the server page that was showing when it
        was pushed (Next copies that tree into the entry), so those addresses must
        keep coming from memory; every other address is the server page, as before.
        If memory has since dropped one, the page is re-read for that address. */
  const qc = useQueryClient();
  const [inBrowser, setInBrowser] = useState<ReadonlySet<string>>(() => new Set());
  const warming = useRef(new Set<string>());
  const warm = (id: string) => {
    if (readChat(qc, id) || warming.current.has(id)) return Promise.resolve();
    warming.current.add(id);
    return loadChatOpen(id).then((r) => {
      warming.current.delete(id);
      if (r.ok && !readChat(qc, id)) {
        writeChat(qc, id, { conversation: r.conversation, meId: r.meId, abilities: r.abilities, messages: r.page.messages, cursor: r.page.next_cursor });
      }
    });
  };
  // Opened chats outlive TanStack's 5-minute default: a Pulse tab is open all day.
  useEffect(() => {
    qc.setQueryDefaults(["pulse", "chat"], { gcTime: 30 * 60_000 });
  }, [qc]);
  const firstChats = (liveChats ?? chats ?? []).slice(0, 8).map((c) => c.id).join(",");
  useEffect(() => {
    if (!firstChats) return;
    let stop = false;
    const t = setTimeout(() => {
      // The chat view's code too, so a switch to a chat in memory never waits for it.
      void loadConversationView();
      const ids = firstChats.split(",");
      const next = (): Promise<void> => {
        const id = ids.shift();
        return stop || !id ? Promise.resolve() : warm(id).then(next);
      };
      void Promise.all([next(), next()]);
    }, 1500);
    return () => {
      stop = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `warm` reads refs and the query client only
  }, [firstChats]);
  const CHAT_HREF = /^\/comms\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
  const chatLinkOf = (target: EventTarget | null) => {
    const a = (target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || (a.target && a.target !== "_self")) return null;
    const m = CHAT_HREF.exec(a.getAttribute("href") ?? "");
    return m ? { a, id: m[1].toLowerCase() } : null;
  };
  const warmFrom = (target: EventTarget | null) => {
    const hit = chatLinkOf(target);
    if (hit) void warm(hit.id);
  };
  const switchInBrowser = (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const hit = chatLinkOf(e.target);
    if (!hit || !readChat(qc, hit.id)) return;
    e.preventDefault(); // `Link` stands down for a click already handled
    window.history.pushState(null, "", `/comms/c/${hit.id}`);
    setInBrowser((s) => (s.has(hit.id) ? s : new Set(s).add(hit.id)));
  };

  const openId = /^\/comms\/c\/([0-9a-f-]{36})/i.exec(pathname)?.[1]?.toLowerCase() ?? null;
  const fromMemory = openId && inBrowser.has(openId) ? readChat(qc, openId) : null;
  const memoryLost = !!openId && inBrowser.has(openId) && !fromMemory;
  // Memory dropped a chat this pane must draw (30 idle minutes): read it back in, then
  // draw it. Only if that read fails does the address go back to the server page.
  const [, setRefilled] = useState(0);
  useEffect(() => {
    if (!memoryLost || !openId) return;
    let live = true;
    void warm(openId).then(() => {
      if (!live) return;
      if (readChat(qc, openId)) {
        setRefilled((n) => n + 1);
        return;
      }
      setInBrowser((s) => {
        const next = new Set(s);
        next.delete(openId);
        return next;
      });
      router.refresh();
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `warm` reads refs and the query client only
  }, [memoryLost, openId, router, qc]);
  const isHome = pathname === "/comms" || pathname === "/comms/home";
  // /comms/new: the New message screen (moved off /comms on 2026-11-05, when
  // /comms became the Home feed). A pane like a conversation.
  const isNew = pathname === "/comms/new";
  // Pulse ▸ Mentions (user 2026-11-06): opens beside the list, Mentions lit.
  const isMentions = pathname === "/comms/mentions";
  // Pulse > Channels opens beside the list too (user 2026-11-13, artifact
  // "Channels Beside Chat List"): it was the one Pulse page that dropped the list.
  const isChannels = pathname === "/comms/channels";
  // Pulse ▸ DMs (user 2026-11-28, artifact "Pulse DMs and Search", option A):
  // beside the list on a laptop, the whole screen on a phone.
  const isDms = pathname === "/comms/dms";
  // 0775: a community's page is part of Pulse too — the list stays beside it.
  const communityId = /^\/comms\/community\/([0-9a-f-]{36})/i.exec(pathname)?.[1]?.toLowerCase() ?? null;
  // Pulse ▸ Files opens a file beside the list too (user 2026-10-31).
  const fileId = /^\/comms\/files\/([0-9a-f-]{36})/i.exec(pathname)?.[1]?.toLowerCase() ?? null;
  // Every conversation opens beside the list since Pulse ▸ Channels (user
  // 2026-10-31): a public channel read before joining is one tap from the
  // list, as a WhatsApp channel is.
  // Search ▸ Recently visited (lib/comms/recent.ts): each chat opened here goes
  // on top of this device's list, with what the list needs to draw its row.
  const openChat = openId ? (liveChats ?? chats)?.find((c) => c.id === openId) ?? null : null;
  useEffect(() => {
    if (!openChat) return;
    rememberPlace(user.id, {
      id: openChat.id,
      title: openChat.title,
      kind: openChat.kind,
      private: openChat.visibility === "private",
      otherUserId: openChat.other_user_id,
    });
  }, [user.id, openChat]);
  const pulse = !!chats && (isHome || isNew || isMentions || isChannels || isDms || !!communityId || !!fileId || !!openId);

  // NO OUTER CARD (user 2026-11-05, "remove this card based"): the frame has
  // no border or corners, and <main> drops its padding around it — sides and
  // top always, bottom from md up, so a phone keeps its tab-bar room
  // (app/(app)/layout.tsx). Pulse runs edge to edge under the tab strip, as
  // WhatsApp Web does.
  return (
    <PhotosProvider photos={photos ?? {}} channelPhotos={channelPhotos ?? {}}>
    <LiveChatsContext.Provider value={liveChats ?? chats ?? null}>
    <div
      data-focus-scope="off"
      data-comms-frame=""
      onClickCapture={switchInBrowser}
      onPointerOverCapture={(e) => warmFrom(e.target)}
      onFocusCapture={(e) => warmFrom(e.target)}
      className="@container/comms flex min-h-[22rem] flex-1 flex-col overflow-hidden bg-surface md:min-h-[30rem]"
    >
      {top}
      {pulse && chats ? (
        // FLAT (user 2026-11-05): wide, the two panes share one white surface
        // with a hairline between them — the 2026-10-29 cards-on-a-muted-ground
        // look is withdrawn. Narrow, one pane fills the frame.
        <div className="relative flex min-h-0 flex-1">
          <aside
            aria-label="Chats"
            // THE PHONE HOME (user 2026-11-14, artifact "Pulse Type and Spacing",
            // Mobile ▸ Home): a floating + starts a chat. Its theme-colour band
            // was removed the same day (screenshot 121350).
            // A LIGHT SHADE OF THE THEME COLOUR (user 2026-11-13, artifact "Pulse
            // Light Sidebar", Medium): it replaced the dark list the same day and
            // follows T ▸ Colour — see [data-pane-tone="light"] in globals.css.
            data-pane-tone="light"
            className={cn(
              PANE,
              // WhatsApp's width (user 2026-10-31, screenshot 122843): 460px wide fits
              // All · Unread · Favourites · Groups · ▾ on one line.
              "relative @3xl/comms:flex @3xl/comms:w-[18rem] @3xl/comms:shrink-0 @3xl/comms:border-r @3xl/comms:border-border",
              isHome && phoneList ? "flex w-full" : "hidden",
            )}
          >
            {/* NO BAND ON THE PHONE (user 2026-11-14, screenshot 121350: "remove
                this in mobile view"). The theme-colour band with the workspace
                name and initials, added the same morning, is gone; the list
                fills the pane as it does on a laptop. */}
            <div className="flex min-h-0 flex-1 flex-col">
            {/* The one step this phone is missing for the Share-sheet tile
                (user 2026-11-20, artifact "Raagam Pulse for every phone", A). */}
            <ShareSetupStrip />
            <ConversationList
              conversations={liveChats ?? chats}
              activeId={openId}
              composing={isNew}
              home={isHome}
              mentionsOpen={isMentions}
              communities={communities}
              activeCommunityId={communityId}
              activeFileId={fileId}
              onNewChat={setNewChat}
              favorites={favorites}
              joinChannels={joinChannels}
              analytics={analytics}
              canCreateChannel={canCreateChannel}
            />
            </div>
            {newChat === null && (
              // button-shape: exempt -- the phone's floating + (a 56px square with a shadow), not a toolbar button
              <button
                type="button"
                onClick={() => setNewChat("direct")}
                aria-label="New chat"
                title="New chat"
                className="absolute bottom-5 right-4 z-20 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-[0_6px_16px_rgba(0,0,0,.28)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
              >
                <Plus className="h-6 w-6" aria-hidden />
              </button>
            )}
            {/* WhatsApp's New chat slides in over the list, same width. */}
            <NewChatPanel
              open={newChat !== null}
              startMode={newChat ?? "direct"}
              onClose={() => setNewChat(null)}
              canCreateChannel={canCreateChannel}
            />
          </aside>
          {/* `data-pulse`: a conversation shown here has the sidebar beside it
              when wide, so it hides its own back arrow (conversation-view.tsx). */}
          <div data-pulse="" className={cn(PANE, "group/pulse flex-1 bg-surface", isHome && phoneList ? "hidden @3xl/comms:flex" : "flex")}>
            {fromMemory && openId ? (
              <ConversationView
                key={openId}
                conversation={fromMemory.conversation}
                initialPage={{ messages: fromMemory.messages, next_cursor: fromMemory.cursor }}
                meId={fromMemory.meId}
                abilities={fromMemory.abilities}
                syncOnMount
              />
            ) : memoryLost ? (
              <p className="m-auto text-sm text-muted-foreground" aria-busy="true">Loading…</p>
            ) : (
              children
            )}
          </div>
          {/* The phone's + on the Home feed: it opens New chat over the list pane. */}
          {pathname === "/comms/home" && newChat === null && (
            // button-shape: exempt -- the phone's floating + (a 56px square with a shadow), not a toolbar button
            <button
              type="button"
              onClick={() => setNewChat("direct")}
              aria-label="New chat"
              title="New chat"
              className="absolute bottom-5 right-4 z-20 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-[0_6px_16px_rgba(0,0,0,.28)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden @3xl/comms:hidden"
            >
              <Plus className="h-6 w-6" aria-hidden />
            </button>
          )}
        </div>
      ) : (
        children
      )}
      <NewConversationSheet key={composeGroup ? "group" : "direct"} startGroup={composeGroup} open={composing} meId={user.id} onClose={() => setComposing(false)} />
    </div>
    </LiveChatsContext.Provider>
    </PhotosProvider>
  );
}
