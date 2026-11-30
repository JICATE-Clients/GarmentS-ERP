"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useAppUser } from "@/lib/auth/permission-context";
import { useCreateIntent } from "@/lib/use-create-intent";
import { createClient } from "@/lib/supabase/client";
import type { ChannelListing, CommunitySummary, ConversationSummary } from "@/lib/comms/types";
import { Plus } from "lucide-react";
import { rememberPulsePlace } from "@/lib/comms/analytics-back";
import { startDraftSync } from "@/lib/comms/drafts";
import { cn } from "@/lib/utils";
import { ConversationList } from "./conversation-list";
import { NewChatPanel, type NewChatMode } from "./new-chat-panel";
import { NewConversationSheet } from "./new-conversation-sheet";
import { PhotosProvider } from "./person-photo";
import { ShareSetupStrip } from "@/components/pwa/share-setup-strip";
import { READ_SYNC_EVENT } from "./read-sync";
import { loadMyChats } from "@/lib/comms/live-reads";
import { LIST_REFRESH_EVENT } from "@/lib/comms/list-refresh";
import { rememberPlace } from "@/lib/comms/recent";
import type { MyFavorite } from "@/lib/favorites/service";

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
 * this person may read — and a debounced re-read of the list (unread counts
 * come from the database, never counted in the browser). A tab returning to
 * view or the network coming back refreshes too, which is what covers an event
 * missed while disconnected.
 *
 * THE LIST ALONE, NOT THE ROUTE (2026-11-24, artifact "Make Pulse fast",
 * change 1). That re-read used to be `router.refresh()`: every message anyone
 * sent re-ran the whole Pulse layout and the open page on every open Pulse —
 * about ten database reads per message, per person — and the list flickered.
 * On the chat list and in a chat, where nothing else on screen depends on a
 * new message (the open chat fetches its own), only `loadMyChats()` runs now
 * and its answer replaces the list in place. Other hub pages (Home, Mentions,
 * Saved …) show message-derived data of their own, so they keep the full
 * refresh. A fresh `chats` prop from any later full refresh still wins.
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
  const instance = useId().replace(/[^A-Za-z0-9]/g, "");
  const [composing, setComposing] = useState(false);
  // The list as last read — from the layout, or from loadMyChats() since.
  const [liveChats, setLiveChats] = useState(chats);
  const [chatsProp, setChatsProp] = useState(chats);
  if (chats !== chatsProp) {
    setChatsProp(chats);
    setLiveChats(chats);
  }
  // Where a new message changes nothing but the list (see the note above).
  const listOnly = useRef(false);
  useEffect(() => {
    listOnly.current = pathname === "/comms" || pathname.startsWith("/comms/c/");
  }, [pathname]);
  // Analytics' "← Back" returns here (lib/comms/analytics-back.ts).
  useEffect(() => rememberPulsePlace(pathname), [pathname]);
  // Drafts (lib/comms/drafts.ts, 0875): whose drafts the list marks, the
  // server's copy pulled in, and anything unsynced sent on leaving the page.
  useEffect(() => startDraftSync(user.id), [user.id]);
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
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dropped = false;
    let seq = 0;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!listOnly.current) {
          router.refresh();
          return;
        }
        // Only the newest answer lands: a slow read never overwrites a newer one.
        const mine = ++seq;
        void loadMyChats().then((r) => {
          if (r.ok && mine === seq) setLiveChats(r.chats);
        });
      }, 300);
    };
    const channel = supabase
      .channel(`comms-list:${user.id}:${instance}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "comm_messages" }, refresh)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          if (dropped) refresh(); // back after a drop: catch up on what was missed
          dropped = false;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          dropped = true;
        }
      });
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("online", refresh);
    // 0871: a chat read (or marked unread) on ANOTHER device of this person —
    // the list's counts and the Pulse badge follow (components/comms/read-sync.tsx).
    window.addEventListener(READ_SYNC_EVENT, refresh);
    // A Pulse screen saying only the list's rows changed (lib/comms/list-refresh.ts).
    window.addEventListener(LIST_REFRESH_EVENT, refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener(READ_SYNC_EVENT, refresh);
      window.removeEventListener(LIST_REFRESH_EVENT, refresh);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
  }, [router, user.id, instance]);

  const openId = /^\/comms\/c\/([0-9a-f-]{36})/i.exec(pathname)?.[1]?.toLowerCase() ?? null;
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
    <div
      data-focus-scope="off"
      data-comms-frame=""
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
            {children}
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
    </PhotosProvider>
  );
}
