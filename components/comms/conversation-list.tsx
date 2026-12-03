"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition, type CSSProperties, type ReactNode } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  Ban,
  Eye,
  EyeOff,
  Mail,
  MessageSquareDot,
  Repeat,
  Volume2,
  VolumeX,
  ChevronsDownUp,
  ChevronsUpDown,
  EllipsisVertical,
  FolderInput,
  FolderMinus,
  Trash2,
  UserPlus,
  AtSign,
  Bell,
  BellOff,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Compass,
  FileText,
  Heart,
  HeartOff,
  House,
  MessagesSquare,
  ChartColumn,
  LogOut,
  Megaphone,
  Pin,
  PinOff,
  Hash,
  Loader2,
  Lock,
  MessageCircle,
  MessageCirclePlus,
  Plus,
  Search,
  Star,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PulseConfirm } from "./pulse-confirm";
import { DropdownMenu, type DropdownItem } from "@/components/ui/dropdown-menu";
import { ChatRowSheet } from "./chat-row-sheet";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { Truncated } from "@/components/ui/truncated";
import { useToast } from "@/components/ui/toast";
import { useAppUser } from "@/lib/auth/permission-context";
import { deleteChatForMe, joinChannel, leaveConversation, markRead, markUnread, setBlocked, setChatFlags, setMuted } from "@/lib/comms/actions";
import { setChannelVisibility, setConversationPrefs } from "@/lib/comms/channel-actions";
import { loadChannelsToFind, loadPulseFiles } from "@/lib/comms/pulse-actions";
import type { FileKind, PulseFile } from "@/lib/comms/files-service";
import { messageHref } from "@/lib/comms/search";
import { searchMore } from "@/lib/comms/search-actions";
import { chatIsMuted, type ChannelListing, type CommunitySummary, type ConversationSummary, type MessageHit } from "@/lib/comms/types";
import { fmtDate } from "@/lib/format";
import { glowVars } from "@/lib/ui/buyer-glow";
import { cn } from "@/lib/utils";
import { useChatDrafts } from "@/lib/comms/drafts";
import { useUnsentChats, type OutboxStatus } from "@/lib/comms/outbox";
import { MessageStatus } from "./message-status";
import { clockTime, fileSize, initials } from "./message-body";
import { CommunityAvatar } from "./community-avatar";
import { NewCommunitySheet } from "./new-community-sheet";
import { PhotoImg, useChannelPhoto, useUserPhoto } from "./person-photo";
import { ShortScrollbar } from "./short-scrollbar";
import { nameCase } from "@/lib/comms/name-case";
import { WithPresence } from "./presence";
import { CHANNELS_CHANGED } from "./sidebar-channels";
import type { MyFavorite } from "@/lib/favorites/service";

type Filter = "all" | "unread" | "favorites" | "groups" | "communities" | "channels" | "files";

/**
 * WHATSAPP'S FILTER ROW (user 2026-10-31, screenshots 115240 / 122326 / 122843,
 * and the Pulse Communities mockup: "apply this artifact").
 *
 * TWO STATES, as WhatsApp (screenshots 115240 · 122326 · 113348 · 113356):
 *  - an ordinary filter → All · Unread · Favourites · Groups · ▾, and ▾ holds
 *    only Communities, Channels, Files, each with its count;
 *  - Communities / Channels / Files chosen → the row shrinks to
 *    All · <that one> · ▾, and ▾ lists EVERY filter with the tick on it. Neutral outlined
 * pills with the chosen one light green, a round ▾, and NO sideways scrolling:
 * the row wraps at the very narrowest instead. This replaces the 2026-10-29
 * one-colour-per-filter chips.
 */
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "favorites", label: "Starred" },
  { value: "groups", label: "Groups" },
  { value: "communities", label: "Communities" },
  { value: "channels", label: "Channels" },
  { value: "files", label: "Files" },
];

const CHIP =
  "inline-flex h-8 min-w-0 items-center gap-1 md:h-6 whitespace-nowrap rounded-full border px-3 text-[12px] font-semibold md:px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const CHIP_OFF = "border-[#d1d7db] bg-surface text-[#54656f] hover:bg-surface-muted dark:border-[#3b4a54] dark:text-[#aebac1]";
// The chosen filter, the unread counts and the search focus follow the theme
// colour (user 2026-11-02) instead of WhatsApp's green and the old coral.
const CHIP_ON = "border-[color-mix(in_srgb,var(--primary)_30%,transparent)] bg-primary-soft text-primary";

/** The Communities green, for the announcement tag and the community rows. */
const COMMUNITY_TINT = "bg-[color-mix(in_srgb,#1f9d6b_14%,var(--surface))] text-[#137a52] dark:text-[#6fdcaa]";

const EMPTY: Record<Filter, [string, string]> = {
  all: ["No chats yet", "Start one with New chat."],
  unread: ["You are all caught up", "New messages will show up here."],
  favorites: ["Nothing starred yet", "Star a chat from its ⌄ menu to keep it here."],
  groups: ["No groups yet", "Start one with New chat."],
  communities: ["No communities yet", "Start one with New community, or ask an admin to add you."],
  channels: ["No channels yet", "Join one below, or browse every channel."],
  files: ["No files yet", "Files shared in your chats, groups and channels show up here."],
};

/** The unread colour: the time on an unread chat, its badge, a favourite's ring. */
const UNREAD_TEXT = "text-primary";
const UNREAD_FILL = "bg-primary text-primary-foreground";

/**
 * The person's own colour on an avatar: the same stable per-name hue the buyer
 * cards wear (`glowVars`, lib/ui/buyer-glow.ts), read through `--ink`/`--glow`.
 * Round for a person, a rounded square for a group or channel.
 */
export const AVATAR_TINT =
  "bg-[color-mix(in_srgb,var(--glow)_20%,var(--surface))] text-[var(--ink)] dark:text-[color-mix(in_srgb,var(--ink)_55%,white)]";

export function avatarStyle(name: string): CSSProperties {
  return glowVars(name) as CSSProperties;
}

/**
 * PULSE'S CHAT LIST, THE COLOURFUL REDESIGN (user 2026-10-29, the "Pulse —
 * colourful redesign" board: "apply this in pulse module"). It replaces the
 * dark Slack-style sidebar of the same day. A white card beside the open
 * conversation (comms-shell.tsx, "PULSE IS TWO PANES"):
 *
 * - "Pulse", how many unread messages across how many chats, and New chat.
 * - The search over chats and messages (searchMore — RLS decides every hit).
 * - All · Unread · Favourites · Groups, each a coloured, counted chip.
 * - FAVOURITES as a row of ringed avatars (the ring turns coral while unread).
 * - Archived, then one list of chats, newest first: a coloured avatar, the
 *   name and time, a Group / Channel tag, the last message WhatsApp's way
 *   ("You: …", "ROJA: …"), the star and the unread count.
 *
 * Favourite and Archived are the PERSON's own flags (0764), never the channel
 * archive an admin sets for everyone.
 *
 * ## THE FILTER ROW IS WHATSAPP'S (user 2026-10-31, the Pulse Communities mockup)
 *
 * All · Unread · Favourites · Groups as chips, then ▾ (screenshot 115240). The
 * ▾ menu holds every filter with its count and a tick, Communities included;
 * picking Communities adds its green chip to the row. On a narrow phone the
 * row scrolls sideways rather than wrapping onto a second line.
 *
 * ## COMMUNITIES (0775)
 *
 * The Communities filter lists the person's communities the way WhatsApp
 * does: the community, then its Announcements, then the groups of it they are
 * in (two, then "View all"). The community itself opens its page beside the
 * list (/comms/community/<id>). Before 0775 is applied `communities` is null
 * and the filter says so instead of reading empty.
 */
export function ConversationList({
  conversations,
  activeId = null,
  composing = false,
  home = false,
  mentionsOpen = false,
  communities,
  activeCommunityId = null,
  activeFileId = null,
  onNewChat,
  favorites,
  joinChannels = null,
  analytics = false,
  canCreateChannel = false,
}: {
  /** Public channels to join, read with the page (layout.tsx); null = not read,
   *  and the list reads them itself. */
  joinChannels?: ChannelListing[] | null;
  /** 0874 (user 2026-11-20, options A + S1): Create a channel AND Create new
   *  section are offered only to a Super Admin or someone a Super Admin allowed. */
  canCreateChannel?: boolean;
  /** 0857: a workspace owner / admin — adds the Analytics shortcut. */
  analytics?: boolean;
  conversations: ConversationSummary[];
  /** The person's Home Favourites (lib/favorites/service.ts), drawn as a strip
   *  above the shortcuts. Absent = no strip. */
  favorites?: MyFavorite[];
  /** 0775: the caller's communities; null when 0775 is not applied. */
  communities?: CommunitySummary[] | null;
  /** The community page open beside the list, lit. */
  activeCommunityId?: string | null;
  /** The file open beside the list (/comms/files/<id>), lit. */
  activeFileId?: string | null;
  /** The conversation open beside the list, lit. */
  activeId?: string | null;
  /** /comms/new — the New message screen is open beside the list. */
  composing?: boolean;
  /** Slide the New chat panel in over this list (new-chat-panel.tsx), in
   *  direct or group mode. Given by comms-shell.tsx. */
  onNewChat?: (mode: "direct" | "group") => void;
  /** /comms — the Home feed is open beside the list (lights the Home shortcut). */
  home?: boolean;
  /** /comms/mentions — Pulse ▸ Mentions is open beside the list (lights its shortcut). */
  mentionsOpen?: boolean;
}) {
  // Lights the DMs / Search shortcuts while their page is open (2026-11-28).
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();
  const me = useAppUser();
  // Chats with a half-typed message (lib/comms/drafts.ts): the row says "Draft".
  const drafts = useChatDrafts();
  // Chats holding a message that has not gone (lib/comms/outbox.ts).
  const unsent = useUnsentChats();

  // YOUR OWN SECTIONS (user 2026-11-05, artifact "section ⋮ menu": "Create new
  // section"). Kept in THIS BROWSER, per login — there is no table for them
  // yet, and a database change needs the user's go-ahead (AGENTS). A chat sits
  // in at most one; moving it out returns it to its kind's heading. Read after
  // mount (localStorage does not exist on the server) and declared above the
  // Archived early return (AGENTS "Hooks above every early return").
  const sectionsKey = `pulse:sections:${me.id}`;
  const [mySections, setMySections] = useState<MySection[]>([]);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setMySections(readSections(sectionsKey)));
    return () => cancelAnimationFrame(raf);
  }, [sectionsKey]);
  function saveSections(next: MySection[]) {
    setMySections(next);
    try {
      localStorage.setItem(sectionsKey, JSON.stringify(next));
    } catch {
      /* storage full or blocked: the change still holds until reload */
    }
  }
  // FOLDING HEADINGS (user 2026-11-05, screenshots 103830 / 143311: "add this
  // type of dropdown in shortcut, direct message, channel and threads"): a ▾
  // before each heading folds THAT section only, and the choice is kept in
  // this browser, per login. Deliberately NOT an accordion (AGENTS "Folds are
  // accordions"): these are kinds of chat, not steps of one editor, and the
  // user's own screenshot keeps several open at once. The open chat is never
  // hidden by a fold, and a search ignores folds.
  const foldKey = `pulse:folded:${me.id}`;
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      try {
        const v: unknown = JSON.parse(localStorage.getItem(foldKey) ?? "{}");
        if (v && typeof v === "object") setFolded(v as Record<string, boolean>);
      } catch {
        /* unreadable: everything open */
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [foldKey]);
  function toggleFold(key: string) {
    setFolded((f) => {
      const next = { ...f, [key]: !f[key] };
      try {
        localStorage.setItem(foldKey, JSON.stringify(next));
      } catch {
        /* storage blocked: holds until reload */
      }
      return next;
    });
  }
  function moveTo(chatId: string, sectionId: string | null) {
    saveSections(mySections.map((ms) => ({ ...ms, ids: [...ms.ids.filter((x) => x !== chatId), ...(ms.id === sectionId ? [chatId] : [])] })));
  }
  const [naming, setNaming] = useState(false);
  const [sectionName, setSectionName] = useState("");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>(activeCommunityId ? "communities" : activeFileId ? "files" : "all");
  const [newCommunity, setNewCommunity] = useState(false);
  // Channels ▸ Find channels and Files are read only once their filter is
  // picked (pulse-actions.ts); null = not read yet.
  const [findChannels, setFindChannels] = useState<ChannelListing[] | null>(joinChannels);
  // THE LIST IS KEPT WHILE IT IS RE-READ (user 2026-11-30): a re-read used to
  // empty it first, so the join block vanished and came back a second later,
  // pushing Direct messages down each time. Now it is only marked stale.
  const [channelsStale, setChannelsStale] = useState(false);
  const [files, setFiles] = useState<PulseFile[] | null>(null);
  const [lazyError, setLazyError] = useState<string | null>(null);
  // PUBLIC CHANNELS BEFORE YOU JOIN (user 2026-11-13, artifact "Public Channels
  // In Pulse"): under All, the Channels section lists the public channels the
  // caller has not joined, below their own, each with Join, so a public channel
  // shows up for everyone the moment it is created. Same reader as Channels >
  // Find channels. Re-read when the chat list itself changes (a join, a leave, a
  // realtime refresh) and when a channel is created or changed in this tab.
  const [seenConversations, setSeenConversations] = useState(conversations);
  if (seenConversations !== conversations) {
    setSeenConversations(conversations);
    setChannelsStale(true);
  }
  useEffect(() => {
    const reread = () => setChannelsStale(true);
    window.addEventListener(CHANNELS_CHANGED, reread);
    return () => window.removeEventListener(CHANNELS_CHANGED, reread);
  }, []);
  useEffect(() => {
    let live = true;
    if ((filter === "channels" || filter === "all") && (findChannels === null || channelsStale)) {
      void loadChannelsToFind().then((r) => {
        if (!live) return;
        setChannelsStale(false);
        if (r.ok) setFindChannels(r.channels);
        else setLazyError(r.error);
      });
    }
    if (filter === "files" && files === null) {
      void loadPulseFiles().then((r) => live && (r.ok ? setFiles(r.files) : setLazyError(r.error)));
    }
    return () => {
      live = false;
    };
  }, [filter, findChannels, channelsStale, files]);
  const [showArchived, setShowArchived] = useState(false);
  const [hits, setHits] = useState<MessageHit[]>([]);
  const [searchingMsgs, setSearchingMsgs] = useState(false);
  const [now] = useState(() => Date.now());
  const [, start] = useTransition();
  // The ⌄ menu on each row (user 2026-11-02, WhatsApp's chat menu).
  const [menuBusy, startMenu] = useTransition();
  const [leaving, setLeaving] = useState<ConversationSummary | null>(null);
  // The person-chat ⌄ menu's follow-ups (user 2026-11-05, artifact "Pulse Chat
  // Menu"): each opens a small surface of its own.
  const [notifyFor, setNotifyFor] = useState<ConversationSummary | null>(null);
  const [moveFor, setMoveFor] = useState<ConversationSummary | null>(null);
  const [blocking, setBlocking] = useState<ConversationSummary | null>(null);
  // 0851: the owner's channel waiting on "Make public / Make private?" (artifact "Channel List Visibility").
  const [switchingVis, setSwitchingVis] = useState<ConversationSummary | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const seq = useRef(0);

  // "↓ N MORE UNREAD" (user 2026-11-05, the chat-app mockup): how many unread
  // rows sit below the list's visible edge. Measured from the DOM on scroll —
  // rows carry `data-unread` — so it counts exactly what the operator cannot
  // see, whatever filter or search is drawing the list. Declared above the
  // Archived early return (AGENTS "Hooks above every early return").
  // PER-SECTION "UNREAD ONLY" SWITCH (user 2026-11-05, chat-app reference
  // "Toggle unread filter"): on a heading, narrows just that section.
  const [unreadOnly, setUnreadOnly] = useState<Record<string, boolean>>({});
  // THE OPEN CHANNEL STAYS WHERE YOU CLICKED IT (user 2026-11-24, artifact
  // "Open Channel Stays Put"): an unread channel is lifted to the top, and
  // opening it marked it read and dropped it straight back to its A-to-Z place
  // under the cursor. Its place (bucket + time) is frozen at the moment it
  // opens and released when another chat opens or you leave; only then does it
  // settle. Set during render, not in an effect, so there is no frame where it jumps.
  const [held, setHeld] = useState<HeldPlace>({ id: null, rank: "rest", at: 0 });
  if (held.id !== (activeId ?? null)) {
    const open = activeId ? conversations.find((c) => c.id === activeId) : undefined;
    setHeld({ id: activeId ?? null, rank: open ? channelRank(open) : "rest", at: open ? lastAt(open) : 0 });
  }
  // SHOW ALL / SHOW FEWER (user 2026-11-05, chat-app reference): a section
  // longer than SECTION_PEEK rows can be shortened to its newest SECTION_PEEK.
  // OPEN BY DEFAULT (user 2026-11-19, screenshot of "Show all (4 more)"): every
  // row shows until the operator presses "Show fewer"; a key absent here = open.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const listRef = useRef<HTMLElement>(null);
  const [below, setBelow] = useState(0);
  useEffect(() => {
    const nav = listRef.current;
    if (!nav) return;
    const measure = () => {
      const edge = nav.getBoundingClientRect().bottom - 4;
      setBelow(Array.from(nav.querySelectorAll("[data-unread]")).filter((el) => el.getBoundingClientRect().top >= edge).length);
    };
    const raf = requestAnimationFrame(measure);
    nav.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      nav.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [conversations, filter, q, showArchived]);
  function nextUnread() {
    const nav = listRef.current;
    if (!nav) return;
    const edge = nav.getBoundingClientRect().bottom - 4;
    const el = Array.from(nav.querySelectorAll("[data-unread]")).find((x) => x.getBoundingClientRect().top >= edge);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  const term = q.trim();
  const searching = term.length > 0;

  useEffect(() => {
    const mine = ++seq.current;
    if (term.length < 2) return;
    const t = setTimeout(async () => {
      setSearchingMsgs(true);
      const r = await searchMore({ q: term, sort: "newest" });
      if (mine !== seq.current) return; // a newer keystroke owns the list
      setSearchingMsgs(false);
      setHits(r.ok ? r.hits.slice(0, 20) : []);
    }, 300);
    return () => clearTimeout(t);
  }, [term]);

  // A pinned chat sits at the top, newest activity first among the pinned
  // (sort is stable, so each half keeps the server's order).
  const all = [...conversations].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
  const active = all.filter((c) => !c.archived);
  const archived = all.filter((c) => c.archived);
  // Each filter carries how many conversations it would show, counted by the
  // same tests the list uses, so a number and the list under it never disagree.
  const tests: Record<Filter, (c: ConversationSummary) => boolean> = {
    all: () => true,
    unread: (c) => c.unread_count > 0,
    favorites: (c) => c.favorite,
    groups: (c) => c.kind === "group",
    communities: (c) => !!c.community_id,
    channels: (c) => c.kind === "channel",
    files: () => false,
  };
  const communityList = communities ?? [];
  const communityName = new Map(communityList.map((cm) => [cm.id, cm.name]));
  // WhatsApp's Communities number: communities with something unread in them.
  const unreadIn = (cm: CommunitySummary) =>
    active.some((c) => (c.community_id === cm.id || c.id === cm.announcement_id) && c.id !== activeId && !quiet(c) && c.unread_count > 0);
  const weekAgo = now - 7 * 86_400_000;
  const countOf = (f: Filter): number =>
    f === "communities"
      ? communityList.filter(unreadIn).length
      : f === "channels"
        ? active.filter((c) => c.kind === "channel" && c.id !== activeId && !quiet(c) && c.unread_count > 0).length
        : f === "files"
          ? (files ?? []).filter((x) => new Date(x.created_at).getTime() >= weekAgo).length
          : active.filter(tests[f]).length;

  const lower = term.toLowerCase();
  const shown = searching
    ? all.filter((c) => c.title.toLowerCase().includes(lower) || (c.last_body ?? "").toLowerCase().includes(lower))
    : // Under the Unread chip the open chat stays listed after it is read (same rule as the envelope).
      active.filter((c) => tests[filter](c) || (filter === "unread" && c.id === activeId));
  // Announcements and community groups go under Groups: anything that is not a
  // person-to-person chat or a channel.
  // A chat moved into one of your sections leaves its kind's heading.
  const placed = new Map<string, string>();
  for (const ms of mySections) for (const id of ms.ids) placed.set(id, ms.id);
  const loose = shown.filter((c) => !placed.has(c.id));
  const sections: { key: string; title: string; items: ConversationSummary[]; mine?: MySection }[] = [
    ...mySections.map((ms) => ({ key: `my-${ms.id}`, title: ms.name, items: shown.filter((c) => placed.get(c.id) === ms.id), mine: ms })),
    // NO GROUPS HEADING (user 2026-11-05, screenshot 160050: "remove this
    // groups field"). Group chats, announcements and community groups now sit
    // with the person chats under Direct messages, in the same newest-first
    // order — the heading went, the chats did not.
    // CHANNELS FIRST, DIRECT MESSAGES NEXT (user 2026-11-16, artifact "Pulse
    // Sidebar Order"): only the order of the two headings changed.
    // A TAG LIFTS A CHANNEL, A MESSAGE DOES NOT (user 2026-11-17, artifact
    // "Channel Unread Rules"): a channel where someone @mentioned you jumps to
    // the top of Channels, newest mention first; a channel with only plain
    // unread messages keeps its place and just turns bold with a grey count.
    // Opening it clears the mention, so it drops back to where it was.
    { key: "channel", title: "Channels", items: liftMentioned(loose.filter((c) => c.kind === "channel"), activeId, held) },
    { key: "direct", title: "Direct messages", items: loose.filter((c) => c.kind !== "channel") },
  ];
  const takenNames = new Set(["DIRECT MESSAGES", "GROUPS", "CHANNELS", ...mySections.map((ms) => ms.name.toUpperCase())]);
  const newName = sectionName.trim();
  const nameProblem = newName && takenNames.has(newName.toUpperCase()) ? "A section with this name already exists." : null;
  // The heading's ⋮ (user 2026-11-05, artifact "section ⋮ menu"): two items —
  // the way to start one of THIS kind, and Create new section.
  // DIRECT MESSAGES ⋮ IS JUST "NEW CHAT" (user 2026-11-17, artifact "Pulse
  // Direct Messages Menu"): Start direct message, New group and Create new
  // section left it. New group is still at the top of the New chat panel.
  const sectionMenu = (s: (typeof sections)[number]): DropdownItem[] =>
    s.key === "direct" && !s.mine
      ? [{ label: "New chat", icon: MessageCirclePlus, onClick: () => (onNewChat ? onNewChat("direct") : router.push("/comms?new=1")) }]
      : sectionMenuOf(s);
  const sectionMenuOf = (s: (typeof sections)[number]): DropdownItem[] => [
    ...(s.mine
      ? [{ label: "Delete section", icon: Trash2, danger: true, onClick: () => saveSections(mySections.filter((x) => x.id !== s.mine?.id)) }]
      : // Channels ⋮ (user 2026-11-05, artifact "Channels ⋮ menu"): Create a
            // channel · Create new section. Browse channels was removed the same
            // day at the user's request; the heading's 🔍 ＋ icons left it too.
            [
              ...(canCreateChannel
                ? [{ label: "Create a channel", icon: UserPlus, onClick: () => router.push("/comms/channels?create=1") }]
                : []),
            ]),
    // 0874 (user 2026-11-20, option S1): the same Super Admin switch as Create
    // a channel. Sections already made stay — moving a chat and Delete section
    // still work; only making a new one needs the switch.
    ...(canCreateChannel
      ? [
          {
            label: "Create new section",
            icon: Plus,
            onClick: () => {
              setSectionName("");
              setNaming(true);
            },
          },
        ]
      : []),
  ];
  const browseRow = !searching && filter === "all";
  // The Mentions shortcut's badge: unread @mentions across chats, the same
  // per-chat `mention_count` the row's "@" reads (never the open chat's).
  const mentions = active.reduce((n, c) => n + (c.id === activeId ? 0 : c.mention_count || 0), 0);
  const msgHits = term.length >= 2 ? hits : [];

  function when(iso: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const day = new Date(d);
    day.setHours(0, 0, 0, 0);
    const days = Math.round((today.getTime() - day.getTime()) / 86_400_000);
    if (days <= 0) return clockTime(iso);
    if (days === 1) return "Yesterday";
    if (days < 7) return d.toLocaleDateString("en-IN", { weekday: "short" });
    return fmtDate(iso);
  }

  /**
   * THE ROW'S ⌄ MENU (user 2026-11-02): WhatsApp's chat menu, holding only what
   * the database can already do — archive, mark read, favourite, mute, leave.
   * The same actions the open chat's ⋮ menu runs (conversation-view.tsx).
   */
  function runMenu(task: () => Promise<{ ok: true } | { ok: false; error: string }>, done?: string, after?: () => void) {
    startMenu(async () => {
      const r = await task();
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      if (done) toast.success(done);
      after?.();
      router.refresh();
    });
  }
  /**
   * THE PERSON-CHAT ⌄ MENU (user 2026-11-05, artifact "Pulse Chat Menu"), in
   * Gmail chat's order: everyday actions, a rule, then Block · Hide · Delete.
   * Hide is 0764's archive; Block and Delete are 0810's. Star is not in it.
   * Groups and channels keep the menu below, with Exit / Leave.
   */
  const personMenu = (c: ConversationSummary): DropdownItem[] => [
    ...(c.unread_count > 0 && c.id !== activeId
      ? [{ label: "Mark as read", icon: CheckCheck, disabled: menuBusy, onClick: () => runMenu(() => markRead(c.id)) }]
      : c.id !== activeId && c.last_author_id && c.last_author_id !== me.id
        ? [{ label: "Mark as unread", icon: MessageSquareDot, disabled: menuBusy, onClick: () => runMenu(() => markUnread(c.id)) }]
        : []),
    {
      label: c.pinned ? "Unpin" : "Pin",
      icon: c.pinned ? PinOff : Pin,
      disabled: menuBusy,
      onClick: () =>
        runMenu(() => setConversationPrefs({ conversation_id: c.id, pinned: !c.pinned }), c.pinned ? "Chat unpinned" : "Chat pinned"),
    },
    {
      label: c.muted ? "Unmute" : "Mute",
      hint: c.muted ? "Notifications paused" : "Pause notifications",
      icon: c.muted ? Volume2 : VolumeX,
      disabled: menuBusy,
      onClick: () => runMenu(() => setMuted(c.id, !c.muted), c.muted ? "Notifications on" : "Notifications muted"),
    },
    {
      label: "Notifications",
      hint: NOTIFY_LABEL[c.notify_level ?? "all"],
      icon: Bell,
      disabled: menuBusy,
      onClick: () => setNotifyFor(c),
    },
    { label: "Move conversation", icon: Repeat, onClick: () => setMoveFor(c) },
    {
      label: c.blocked ? "Unblock" : "Block",
      icon: Ban,
      separatorBefore: true,
      disabled: menuBusy || !c.other_user_id,
      onClick: () =>
        c.blocked && c.other_user_id
          ? runMenu(() => setBlocked(c.other_user_id as string, false), `${c.title} unblocked`)
          : setBlocking(c),
    },
    {
      label: c.archived ? "Unhide conversation" : "Hide conversation",
      icon: c.archived ? Eye : EyeOff,
      disabled: menuBusy,
      onClick: () =>
        runMenu(
          () => setChatFlags({ conversation_id: c.id, archived: !c.archived }),
          c.archived ? `${c.title} moved back to Pulse` : `${c.title} hidden. Find it under Archived.`,
          () => {
            if (!c.archived && c.id === activeId) router.push("/comms");
          },
        ),
    },
    { label: "Delete conversation", icon: Trash2, danger: true, disabled: menuBusy, onClick: () => setDeleting(c) },
  ];

  const rowMenu = (c: ConversationSummary): DropdownItem[] => (c.kind === "direct" ? personMenu(c) : groupMenu(c));
  const groupMenu = (c: ConversationSummary): DropdownItem[] => [
    {
      label: c.archived ? "Unarchive chat" : "Archive chat",
      icon: c.archived ? ArchiveRestore : Archive,
      disabled: menuBusy,
      onClick: () =>
        runMenu(
          () => setChatFlags({ conversation_id: c.id, archived: !c.archived }),
          c.archived ? `${c.title} moved back to Pulse` : `${c.title} archived`,
          () => {
            if (!c.archived && c.id === activeId) router.push("/comms");
          },
        ),
    },
    {
      label: c.pinned ? "Unpin chat" : "Pin chat",
      icon: c.pinned ? PinOff : Pin,
      disabled: menuBusy,
      onClick: () =>
        runMenu(
          () => setConversationPrefs({ conversation_id: c.id, pinned: !c.pinned }),
          c.pinned ? "Chat unpinned" : "Chat pinned",
        ),
    },
    ...(c.unread_count > 0 && c.id !== activeId
      ? [{ label: "Mark as read", icon: CheckCheck, disabled: menuBusy, onClick: () => runMenu(() => markRead(c.id)) }]
      : []),
    {
      label: c.favorite ? "Unstar chat" : "Star chat",
      icon: c.favorite ? HeartOff : Heart,
      disabled: menuBusy,
      onClick: () =>
        runMenu(
          () => setChatFlags({ conversation_id: c.id, favorite: !c.favorite }),
          c.favorite ? "Chat unstarred" : "Chat starred",
        ),
    },
    // A channel's mute is its 🔔's "Mute and hide" (0942); undoing it returns
    // to "Just mentions", where every channel starts.
    c.kind === "channel"
      ? {
          label: quiet(c) ? "Unmute channel" : "Mute and hide",
          icon: quiet(c) ? Bell : BellOff,
          disabled: menuBusy,
          onClick: () =>
            runMenu(
              () => setConversationPrefs({ conversation_id: c.id, notify_level: quiet(c) ? "mentions" : "none" }),
              quiet(c) ? "Channel unmuted" : "Channel muted",
            ),
        }
      : {
          label: c.muted ? "Unmute notifications" : "Mute notifications",
          icon: c.muted ? Bell : BellOff,
          disabled: menuBusy,
          onClick: () => runMenu(() => setMuted(c.id, !c.muted), c.muted ? "Notifications on" : "Notifications muted"),
        },
    // Your own sections (this browser): move the chat in, or back out.
    ...mySections
      .filter((ms) => placed.get(c.id) !== ms.id)
      .map((ms, i) => ({ label: `Move to ${ms.name}`, icon: FolderInput, separatorBefore: i === 0, onClick: () => moveTo(c.id, ms.id) })),
    ...(placed.has(c.id) ? [{ label: "Remove from section", icon: FolderMinus, onClick: () => moveTo(c.id, null) }] : []),
    // PUBLIC ⇄ PRIVATE FROM THE LIST (user 2026-11-16, artifact "Channel List
    // Visibility"): only on a channel you OWN, the same switch as Channel info ▸
    // Who can see it, and the same RPC (0851) refuses anyone else. Asks first.
    ...(c.kind === "channel" && c.my_role === "owner" && !c.is_archived && !c.is_announcement
      ? [
          {
            label: c.visibility === "private" ? "Make public" : "Make private",
            hint: c.visibility === "private" ? "Add everyone in the company" : "Choose who stays",
            icon: c.visibility === "private" ? Hash : Lock,
            separatorBefore: true,
            disabled: menuBusy,
            // 0854: Make private opens the channel on Channel details ▸ Who can
            // see it, where you tick who stays (it needs the member list).
            onClick: () => (c.visibility === "private" ? setSwitchingVis(c) : router.push(`/comms/c/${c.id}?vis=1`)),
          },
        ]
      : []),
    ...(c.kind !== "direct" && !c.is_announcement
      ? [
          {
            label: c.kind === "channel" ? "Leave channel" : "Exit group",
            icon: LogOut,
            danger: true,
            separatorBefore: true,
            disabled: menuBusy,
            onClick: () => setLeaving(c),
          },
        ]
      : []),
  ];

  const row = (c: ConversationSummary, sectioned = false) => (
    <Row
      key={c.id}
      c={c}
      sectioned={sectioned}
      when={when(c.last_message_at)}
      active={c.id === activeId}
      draft={c.id === activeId ? null : drafts.get(c.id) ?? null}
      unsent={c.id === activeId ? null : unsent.get(c.id) ?? null}
      community={c.community_id ? communityName.get(c.community_id) ?? null : null}
      menu={rowMenu(c)}
    />
  );

  const leaveDialog = (
    <>
    <PulseConfirm
      open={!!leaving}
      title={`Leave ${leaving?.title ?? ""}?`}
      confirmLabel={leaving?.kind === "channel" ? "Leave channel" : "Exit group"}
      isPending={menuBusy}
      onCancel={() => setLeaving(null)}
      onConfirm={() => {
        const c = leaving;
        if (!c) return;
        runMenu(
          () => leaveConversation(c.id),
          c.kind === "channel" ? `You left #${c.title.replace(/^#/, "")}` : `You left ${c.title}`,
          () => {
            setLeaving(null);
            if (c.id === activeId) router.push("/comms");
          },
        );
      }}
    />
    <PulseConfirm
      open={!!blocking}
      title={`Block ${blocking?.title ?? ""}?`}
      confirmLabel="Block"
      isPending={menuBusy}
      onCancel={() => setBlocking(null)}
      onConfirm={() => {
        const c = blocking;
        if (!c?.other_user_id) return;
        runMenu(() => setBlocked(c.other_user_id as string, true), `${c.title} blocked`, () => setBlocking(null));
      }}
    />
    <PulseConfirm
      open={!!deleting}
      title={`Delete chat with ${deleting?.title ?? ""}?`}
      confirmLabel="Delete"
      isPending={menuBusy}
      onCancel={() => setDeleting(null)}
      onConfirm={() => {
        const c = deleting;
        if (!c) return;
        runMenu(() => deleteChatForMe(c.id), "Conversation deleted", () => {
          setDeleting(null);
          if (placed.has(c.id)) moveTo(c.id, null);
          if (c.id === activeId) router.push("/comms");
        });
      }}
    />
    <PulseConfirm
      open={!!switchingVis}
      tone="primary"
      title={
        `Make #${(switchingVis?.title ?? "").replace(/^#/, "")} public? Everyone in the company is added and can read its old messages.`
      }
      confirmLabel="Make public"
      isPending={menuBusy}
      onCancel={() => setSwitchingVis(null)}
      onConfirm={() => {
        const c = switchingVis;
        if (!c) return;
        const to = "public";
        runMenu(
          () => setChannelVisibility(c.id, to),
          `#${c.title.replace(/^#/, "")} is now ${to}`,
          () => {
            setSwitchingVis(null);
            window.dispatchEvent(new Event(CHANNELS_CHANGED));
          },
        );
      }}
    />
    <Sheet open={!!notifyFor} onClose={() => setNotifyFor(null)} title="Notifications" size="sm" alignToPane>
      <Field label={`Notify me about ${notifyFor?.title ?? ""}`}>
        <Segmented
          name="pulse-notify-level"
          value={notifyFor?.notify_level ?? "all"}
          options={(["all", "mentions", "none"] as const).map((v) => ({ value: v, label: NOTIFY_LABEL[v] }))}
          disabled={menuBusy}
          onChange={(v) => {
            const c = notifyFor;
            if (!c) return;
            runMenu(
              () => setConversationPrefs({ conversation_id: c.id, notify_level: v }),
              `Notifications: ${NOTIFY_LABEL[v]}`,
              () => setNotifyFor(null),
            );
          }}
        />
      </Field>
    </Sheet>
    <Sheet open={!!moveFor} onClose={() => setMoveFor(null)} title="Move conversation" size="sm" alignToPane>
      {mySections.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          You have no sections yet. Create one from the ⋮ on a heading such as Direct messages, then move this chat into it.
        </p>
      ) : (
        <Field label={`Section for ${moveFor?.title ?? ""}`}>
          <Segmented
            name="pulse-move-section"
            value={(moveFor ? placed.get(moveFor.id) : undefined) ?? ""}
            options={[{ value: "", label: "Direct messages" }, ...mySections.map((ms) => ({ value: ms.id, label: ms.name }))]}
            onChange={(v) => {
              const c = moveFor;
              if (!c) return;
              moveTo(c.id, v || null);
              setMoveFor(null);
              toast.success(v ? `Moved to ${mySections.find((ms) => ms.id === v)?.name ?? "section"}` : "Moved back to Direct messages");
            }}
          />
        </Field>
      )}
    </Sheet>
    </>
  );

  function joinListed(ch: ChannelListing) {
    start(async () => {
      const r = await joinChannel(ch.id);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(`You joined #${ch.name}`);
      setFindChannels((list) => (list ?? []).filter((x) => x.id !== ch.id));
      router.push(`/comms/c/${ch.id}`);
      router.refresh();
    });
  }
  // Public channels to join, shown under All only (a filter or a search is the
  // person narrowing the list). A channel already in their list never repeats.
  const joinable =
    browseRow && findChannels ? findChannels.filter((ch) => !conversations.some((c) => c.id === ch.id)) : [];

  if (showArchived) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-surface">
        <header className="flex items-center gap-2 border-b border-border px-3 py-3">
          <button
            type="button"
            onClick={() => setShowArchived(false)}
            aria-label="Back to chats"
            title="Back to chats"
            className="rounded-xl p-2.5 text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden />
          </button>
          <h1 className="text-lg font-extrabold tracking-tight text-heading">Archived</h1>
        </header>
        <p className="bg-surface-muted px-4 py-2.5 text-xs text-muted-foreground">
          Archived chats stay here when new messages arrive. Unarchive to move a chat back to Pulse.
        </p>
        <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2" aria-label="Archived chats">
          {archived.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">No archived chats.</p>
          ) : (
            <ul className="space-y-0.5">{archived.map((c) => row(c))}</ul>
          )}
        </nav>
        {leaveDialog}
      </div>
    );
  }

  const [emptyTitle, emptyText] = searching
    ? [`No chats match “${term}”`, "Try a name, a department or words from a message."]
    : EMPTY[filter];

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface">
      {/* WhatsApp Web spacing (user 2026-11-02): 16px side margin, 12px between
          search, chips and the list. */}
      <header className="space-y-1.5 py-2 pl-1.5 pr-1 md:py-1.5">
        {/* No "Pulse" title or "All caught up · N chats" line (user 2026-11-02:
            remove the words) — the heading stays for screen readers only. */}
        <h1 className="sr-only">Pulse</h1>

        <div className="flex items-center gap-2">
        <div role="search" className="relative min-w-0 flex-1">
          {term.length >= 2 && searchingMsgs ? (
            <Loader2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#54656f] dark:text-[#aebac1]" aria-hidden />
          ) : (
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#54656f] dark:text-[#aebac1]" aria-hidden />
          )}
          {/* caps-input: exempt -- a search box; the query is not a stored value */}
          <Input
            type="search"
            uppercase={false}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && q) {
                e.preventDefault();
                e.stopPropagation();
                setQ("");
              }
            }}
            aria-label="Search or start a new chat"
            // WhatsApp Web's search (user 2026-11-02): a 40px pill on a warm grey.
            className="h-10 rounded-full border-2 border-transparent md:h-8 bg-surface-muted pl-10 pr-9 text-[12.5px] placeholder:text-muted-foreground focus-visible:border-primary focus-visible:bg-surface focus-visible:ring-0 md:text-[12.5px] [&::-webkit-search-cancel-button]:appearance-none"
          />
          {/* A drawn label, not a placeholder: placeholders are switched off app-wide
              (lib/ui/placeholders.ts), and this box is the one that should say what it is
              (user 2026-11-03). Gone as soon as anything is typed. */}
          {!q && (
            <span className="pointer-events-none absolute inset-y-0 left-10 right-3 flex items-center truncate text-[12.5px] text-muted-foreground">
              Search or start a new chat
            </span>
          )}
          {q && (
            <button
              type="button"
              onClick={() => setQ("")}
              aria-label="Clear search"
              title="Clear search (Esc)"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-muted-foreground hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
        {/* "＋ NEW" ON THE SEARCH ROW (user 2026-11-05, artifact "＋ New pill").
            Since 2026-11-12 (user, WhatsApp's New chat, artifact "Comms New Chat
            Panel") it slides the New chat panel in over this list on every
            width — no more /comms/new To: screen on wide and sheet on narrow. */}
        {onNewChat ? (
          <button type="button" onClick={() => onNewChat("direct")} aria-label="New chat" title="New chat" className={cn(NEW_CHAT, "inline-flex max-md:hidden")}>
            <Plus className="h-4 w-4" aria-hidden /> New
          </button>
        ) : (
          <Link
            href="/comms/new"
            aria-current={composing ? "page" : undefined}
            aria-label="New chat"
            title="New chat"
            className={cn(NEW_CHAT, "inline-flex max-md:hidden")}
          >
            <Plus className="h-4 w-4" aria-hidden /> New
          </Link>
        )}
        </div>

        {/* NO FILTER CHIPS (user 2026-11-05: "remove this"). What they did now
            lives in the list itself: Unread is each heading's switch, Groups and
            Channels are headings (Channels' 🔍 finds more), and Favourites,
            Communities and Files are Shortcuts. Inside one of those views a
            back row says where you are and returns to all chats. */}
        {!searching && filter !== "all" && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setFilter("all")}
              aria-label="Back to all chats"
              title="Back to all chats"
              className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </button>
            <span className="text-sm font-bold text-heading">{FILTERS.find((f) => f.value === filter)?.label}</span>
          </div>
        )}
      </header>

      {!searching && filter === "channels" ? (
        <nav className="min-h-0 flex-1 overflow-y-auto border-t border-border px-2 pb-2 pt-1" aria-label="Channels">
          <Caption>Channels you are in</Caption>
          {active.some((c) => c.kind === "channel") ? (
            <ul className="space-y-0.5">{active.filter((c) => c.kind === "channel").map((c) => row(c))}</ul>
          ) : (
            <p className="px-3 py-2 text-[13px] text-muted-foreground">{EMPTY.channels[0]}. {EMPTY.channels[1]}</p>
          )}
          <Caption>Find channels</Caption>
          {findChannels === null ? (
            lazyError ? (
              <p className="px-3 py-2 text-[13px] text-danger" role="alert">{lazyError}</p>
            ) : (
              <p className="flex items-center gap-2 px-3 py-2 text-[13px] text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading channels…
              </p>
            )
          ) : findChannels.length === 0 ? (
            <p className="px-3 py-2 text-[13px] text-muted-foreground">You are in every public channel.</p>
          ) : (
            <ul className="space-y-0.5">
              {findChannels.map((ch) => (
                <FindChannel
                  key={ch.id}
                  ch={ch}
                  active={ch.id === activeId}
                  onJoin={() => joinListed(ch)}
                />
              ))}
            </ul>
          )}
          <Link
            href="/comms/channels"
            className="mt-2 flex h-9 items-center gap-2.5 rounded-xl px-3 text-sm font-semibold text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Compass className="h-4 w-4" aria-hidden /> Browse all channels
          </Link>
        </nav>
      ) : !searching && filter === "files" ? (
        <FilesPane files={files} error={lazyError} activeFileId={activeFileId} now={now} />
      ) : !searching && filter === "communities" ? (
        <nav className="min-h-0 flex-1 overflow-y-auto border-t border-border px-2 pb-2 pt-1" aria-label="Communities">
          {communities === null ? (
            <p className="mx-4 my-8 text-center text-[13px] text-muted-foreground" role="status">
              Communities are not set up in this database yet. Ask your administrator to apply migration 0775.
            </p>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setNewCommunity(true)}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span aria-hidden className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", COMMUNITY_TINT)}>
                  <Plus className="h-5 w-5" />
                </span>
                <span className="text-[15px] font-bold text-heading">New community</span>
              </button>
              {communityList.length === 0 ? (
                <div className="mx-4 my-8 flex flex-col items-center gap-2 text-center">
                  <p className="text-[15px] font-bold text-foreground">{EMPTY.communities[0]}</p>
                  <p className="text-[13px] text-muted-foreground">{EMPTY.communities[1]}</p>
                </div>
              ) : (
                communityList.map((cm) => (
                  <CommunityBlock
                    key={cm.id}
                    cm={cm}
                    chats={active}
                    activeId={activeId}
                    activeCommunityId={activeCommunityId}
                    when={when}
                  />
                ))
              )}
            </>
          )}
        </nav>
      ) : (
        <>
      {/* A favourite CHAT wears its star on the row (Starred, below). The
          Favourites strip at the top of the list is the person's Home
          Favourites — screens, not chats (user 2026-11-13, option A). */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      {/* A SHORT HANDLE (user 2026-11-05, "intha scroll bar hight a korai"):
          the native bar is hidden and ShortScrollbar draws a fixed 56px one;
          scrolling itself stays native. It replaced the 4px hairline here. */}
      <ShortScrollbar target={listRef} />
      <nav ref={listRef} className="scrollbar-none min-h-0 flex-1 overflow-y-auto px-1 pb-12 max-md:px-0" aria-label="Chats">
        {/* SHORTCUTS (user 2026-11-05, the chat-app mockup): Home, Mentions and
            Saved above the chats. Flat since 2026-11-05 (user: "card mari
            irukkathalma remove pannu") — a hairline beneath, no grey box. Under All only — a filter or
            a search is the operator narrowing the list, not navigating. */}
        {/* NO FAVOURITES CARD (user 2026-11-13, screenshot 141156: "remove
            this"). It was added the same day (artifact "Pulse Sidebar
            Favourites", option A) and withdrawn; Favourites stay on Home. The
            `favorites` prop is still passed in, but nothing draws it. */}
        {!searching && filter === "all" && (
          <section aria-labelledby="pulse-sec-shortcuts" className="mb-1 border-b border-border pb-1 max-md:mb-0">
            <h2 id="pulse-sec-shortcuts" className="flex items-center px-1 pb-0.5 pt-1 text-[15px] font-extrabold text-heading max-md:min-h-10 max-md:px-3 max-md:py-0 max-md:text-[16px]">
              <FoldToggle title="Shortcuts" folded={!!folded.shortcuts} onToggle={() => toggleFold("shortcuts")} />
            </h2>
            {/* THREE CHIPS IN A ROW on a phone (user 2026-11-14, screenshot
                123339: "compacted") — they were three tall cards with a second
                line; now one 36px line each, sharing the width. */}
            <ul hidden={!!folded.shortcuts} className="flex flex-col px-1 pb-1.5 pt-0.5 max-md:flex-row max-md:gap-2 max-md:px-4 max-md:pb-2 max-md:pt-0">
              <Shortcut href="/comms/home" icon={House} label="Home" on={home} />
              {/* DMs and Search (user 2026-11-28, artifact "Pulse DMs and Search",
                  option A). A phone has them on Pulse's bottom bar, so there they
                  stay off the chip row. */}
              <Shortcut href="/comms/dms" icon={MessagesSquare} label="DMs" on={pathname === "/comms/dms"} laptopOnly />
              {/* Pulse ▸ Mentions, not Notifications (user 2026-11-06): the badge
                  counts unread @mentions, so the page lists exactly those. */}
              <Shortcut href="/comms/mentions" icon={AtSign} label="Mentions" count={mentions} on={mentionsOpen} />
              {/* Starred = the chats wearing the star (the Favourites flag, 0764)
                  — user 2026-11-05: Saved, Favourites, Communities and Files
                  removed from the card, Starred added. Saved messages stay
                  reachable from the open chat's menu. */}
              <Shortcut onClick={() => setFilter("favorites")} icon={Star} label="Starred" count={countOf("favorites")} />
              {/* Pulse ▸ Analytics (0857, user 2026-11-17): workspace owners and
                  admins only; the page and the database refuse everyone else. */}
              <Shortcut href="/comms/search" icon={Search} label="Search" on={pathname === "/comms/search"} laptopOnly />
              {analytics && <Shortcut href="/comms/analytics" icon={ChartColumn} label="Analytics" />}
              {/* No "Channels" shortcut (user 2026-11-13, artifact "Shortcuts Without
                  Channels"): it was added the same day and removed on request. */}
            </ul>
          </section>
        )}
        {!searching && filter === "all" && archived.length > 0 && (
          <button
            type="button"
            onClick={() => setShowArchived(true)}
            className="mb-1 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-lg bg-[color-mix(in_srgb,#6c5ce7_16%,var(--surface))] text-[#5b4bd6] dark:text-[#b4a9ff]">
              <Archive className="h-[18px] w-[18px]" />
            </span>
            <span className="flex-1 text-[15px] font-bold text-foreground">Archived</span>
            <span className="rounded-full bg-[color-mix(in_srgb,#6c5ce7_16%,var(--surface))] px-2.5 py-0.5 text-xs font-bold tabular-nums text-[#5b4bd6] dark:text-[#b4a9ff]">
              {archived.length}
            </span>
          </button>
        )}

        {/* DIRECT MESSAGES · GROUPS · CHANNELS (user 2026-11-04, the Pulse mobile
            mockup): the filter chips stay, and whatever they show is split by
            kind under its own heading, newest first within it. A heading with
            nothing under it is not drawn, except Channels under All, which
            always carries Browse channels (it used to be pinned under the list;
            since 2026-11-04 it is an icon on that heading).
            The headings do not fold: a fold here would have to be an accordion
            (one open at a time), which would hide one kind behind the other. */}
        {shown.length > 0 || browseRow ? (
          <>
            {sections.map((s) => {
              // The heading's unread switch narrows only this section; under the
              // Unread chip or a search it has nothing to add, so it is not drawn.
              const canNarrow = !searching && filter !== "unread" && s.items.length > 0;
              const only = canNarrow && !!unreadOnly[s.key];
              const items = only ? s.items.filter((c) => c.id === activeId || (!quiet(c) && c.unread_count > 0)) : s.items;
              // An empty section of your own still shows under All, so a section
              // just created is there to move chats into.
              const joinHere = s.key === "channel" && !folded[s.key] ? joinable : [];
              return s.items.length === 0 && !((s.key === "channel" || s.mine) && browseRow) ? null : (
                <section key={s.key} aria-labelledby={`pulse-sec-${s.key}`} className="group/sec max-md:border-b max-md:border-border max-md:pb-1.5">
                  <h2
                    id={`pulse-sec-${s.key}`}
                    // Sentence case (user 2026-11-05, chat-app mockup); 14px bold in
                    // the ink colour since 2026-11-14 (artifact "Pulse Type and
                    // Spacing", compact) — it was 12px grey.
                    className="flex items-center gap-2 px-1 pb-0.5 pt-3 text-[15px] font-bold text-heading max-md:min-h-10 max-md:px-3 max-md:py-0 max-md:text-[16px] font-extrabold"
                  >
                    <FoldToggle title={s.title} folded={!searching && !!folded[s.key]} onToggle={() => toggleFold(s.key)} disabled={searching} />
                    {/* HOVER ONLY (user 2026-11-05, artifacts "unread switch on hover"
                        and "section ⋮ menu"): the unread switch and the ⋮ are
                        hidden at rest and shown while the mouse is over the
                        section, while either has focus, while the menu is open,
                        and always once the switch is ON (so a shortened section
                        says why). Opacity, not display, so their space is kept and
                        Channels' 🔍 ＋ never jump. A touch screen has no hover, so
                        there they are always shown. */}
                    <span
                      className={cn(
                        "ml-auto flex items-center gap-0.5 transition-opacity",
                        only
                          ? "opacity-100"
                          : "opacity-0 focus-within:opacity-100 group-hover/sec:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(hover:none)]:opacity-100",
                      )}
                    >
                      {canNarrow && (
                        <UnreadOnlyButton
                          on={only}
                          onChange={(v) => setUnreadOnly((m) => ({ ...m, [s.key]: v }))}
                          label={`Show only unread in ${s.title}`}
                        />
                      )}
                      {/* 0874: nothing left to offer (no switch, not a section
                          of their own) → no ⋮ at all, never an empty menu. */}
                      {sectionMenu(s).length > 0 && (
                        <DropdownMenu
                          label={`Section actions for ${s.title}`}
                          trigger={<EllipsisVertical className="h-4 w-4" aria-hidden />}
                          triggerClassName="grid h-7 w-7 place-items-center rounded-full text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          items={sectionMenu(s)}
                          compact
                          menuWidth={210}
                        />
                      )}
                    </span>
                  </h2>
                  {items.length > 0 ? (
                    (() => {
                      // A search shows every hit; otherwise a long section peeks.
                      // The open chat is never hidden by the peek.
                      const shut = !searching && !!folded[s.key];
                      const long = !searching && !shut && items.length > SECTION_PEEK;
                      const open = expanded[s.key] ?? true;
                      // The open chat joins the peek IN ITS OWN PLACE (user 2026-11-16,
                      // screenshot: General was tacked on under "developers", out of
                      // order). And "Show all" is drawn only while it would show
                      // something more — with 4 rows and the 4th open, all 4 were
                      // already on screen and the button opened nothing.
                      const visible = shut
                        ? items.filter((c) => c.id === activeId)
                        : long && !open
                          ? items.filter((c, i) => i < SECTION_PEEK || c.id === activeId)
                          : items;
                      if (visible.length === 0) return null;
                      const hidden = items.length - visible.length;
                      return (
                        <>
                          <ul>{visible.map((c) => row(c, true))}</ul>
                          {long && (open || hidden > 0) && (
                            // button-shape: exempt -- a list row ("Show all"), drawn like the chat rows above it
                            <button
                              type="button"
                              aria-expanded={open}
                              onClick={() => setExpanded((m) => ({ ...m, [s.key]: !open }))}
                              className="flex h-8 w-full items-center gap-2.5 rounded-full px-3 text-left text-[15px] text-foreground md:h-[34px] md:gap-3.5 max-md:h-10 max-md:gap-5 max-md:rounded-none max-md:px-4 max-md:text-[15px] max-md:text-muted-foreground transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {open ? (
                                <ChevronsDownUp className="h-4 w-4 shrink-0 text-muted-foreground max-md:mx-1" aria-hidden />
                              ) : (
                                <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground max-md:mx-1" aria-hidden />
                              )}
                              {open ? "Show fewer" : `Show all (${hidden} more)`}
                            </button>
                          )}
                        </>
                      );
                    })()
                  ) : only ? (
                    <p className="px-3 py-1.5 text-xs text-muted-foreground">Nothing unread here.</p>
                  ) : s.mine ? (
                    <p className="px-3 py-1.5 text-xs text-muted-foreground">Move chats here from their ⌄ menu.</p>
                  ) : null}
                  {joinHere.length > 0 && (
                    <>
                      <p className="px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Public · join to take part
                      </p>
                      <ul>
                        {joinHere.map((ch) => (
                          <FindChannel key={ch.id} ch={ch} active={ch.id === activeId} onJoin={() => joinListed(ch)} compact />
                        ))}
                      </ul>
                    </>
                  )}
                </section>
              );
            })}
          </>
        ) : (
          <div className="mx-4 my-8 flex flex-col items-center gap-2 text-center">
            <span aria-hidden className="flex h-[52px] w-[52px] items-center justify-center rounded-2xl bg-primary-soft text-primary">
              <MessageCircle className="h-6 w-6" />
            </span>
            <p className="text-[15px] font-bold text-foreground">{emptyTitle}</p>
            <p className="text-[13px] text-muted-foreground">{emptyText}</p>
          </div>
        )}

        {/* NO THREADS SECTION (user 2026-11-14, "remove threads"): the list of
            threads I started or replied in is gone from the chat list. A thread
            is still opened from its message (Reply in thread) or a search hit. */}

        {term.length >= 2 && (
          <section aria-label="Messages" className="mt-3">
            <Caption>Messages</Caption>
            {searchingMsgs && msgHits.length === 0 ? (
              <p className="px-3 py-1 text-xs text-muted-foreground">Searching…</p>
            ) : msgHits.length === 0 ? (
              <p className="px-3 py-1 text-xs text-muted-foreground">No messages match “{term}”.</p>
            ) : (
              <ul className="space-y-0.5">
                {msgHits.map((h) => (
                  <li key={h.message.id}>
                    <Link
                      href={messageHref(h.message)}
                      className="flex flex-col gap-0.5 rounded-2xl px-3 py-2 text-sm hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="break-words font-bold text-foreground">{h.conversation_title}</span>
                      <Truncated
                        text={`${h.message.author_name ? `${h.message.author_name}: ` : ""}${h.message.body ?? ""}`}
                        className="block text-xs text-muted-foreground"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

      </nav>
      {below > 0 && (
        // button-shape: exempt -- a floating pill over the list (chat-app "↓ N more unread"), not an action button
        <button
          type="button"
          onClick={nextUnread}
          className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary-soft px-3.5 py-1.5 text-xs font-bold text-primary shadow-md hover:bg-[color-mix(in_srgb,var(--primary)_20%,var(--surface))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden /> {below} more unread
        </button>
      )}
      </div>
        </>
      )}
      {communities !== null && communities !== undefined && (
        <NewCommunitySheet open={newCommunity} onClose={() => setNewCommunity(false)} taken={communityList.map((cm) => cm.name)} />
      )}
      {leaveDialog}
      <Sheet
        open={naming}
        onClose={() => setNaming(false)}
        title="Create new section"
        size="sm"
        alignToPane
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" onClick={() => setNaming(false)}>
              Cancel
            </Button>
            <Button
              disabled={!canCreateChannel || !newName || !!nameProblem}
              onClick={() => {
                if (!canCreateChannel) return;
                saveSections([...mySections, { id: crypto.randomUUID(), name: newName, ids: [] }]);
                setNaming(false);
                toast.success(`Section ${newName} created. Move chats into it from their ⌄ menu.`);
              }}
            >
              Create
            </Button>
          </div>
        }
      >
        <Field label="Section name" required hint={nameProblem ?? "Your own heading, e.g. Buyers. Saved in this browser."}>
          <Input value={sectionName} maxLength={40} onChange={(e) => setSectionName(e.target.value)} aria-invalid={!!nameProblem} autoFocus />
        </Field>
      </Sheet>
    </div>
  );
}

/**
 * A list heading's ▾ and its words, as one button: ▾ open, ▸ folded. The
 * heading's own extras (the unread count, the switch, the ⋮) stay outside it.
 */
function FoldToggle({ title, folded, onToggle, disabled = false }: { title: string; folded: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    // button-shape: exempt -- a list heading (▾ and its words), not an action button
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-expanded={!folded}
      title={folded ? `Show ${title}` : `Hide ${title}`}
      // The ⌄ in a 20px column 12px in and the words 46px in (14px gap since
      // 2026-11-28, Slack's spacing), so a heading lines up with the icons and
      // names of the rows under it; 26px / 18px on a phone (words 60px in).
      className="-my-0.5 flex min-w-0 items-center gap-2.5 rounded-md px-2 py-0.5 md:gap-3.5 text-left max-md:gap-[18px] max-md:px-1 hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:hover:bg-transparent"
    >
      <span aria-hidden className="flex w-5 shrink-0 justify-center max-md:w-[26px]">
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", folded && "-rotate-90")} strokeWidth={2.4} />
      </span>
      <span className="min-w-0 break-words">{title}</span>
    </button>
  );
}

/**
 * A heading's "Unread only" control — an envelope, not a switch (user
 * 2026-11-06, artifact "Pulse: Unread-only switch → icon", option A). Off:
 * grey. On: tinted like the open chat, with a dot, and the tooltip says how to
 * go back. Same 28px round as the ⋮ beside it, so the heading does not move.
 */
export function UnreadOnlyButton({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    // button-shape: exempt -- a 28px round heading icon beside the section ⋮, drawn like that ⋮
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      title={on ? "Show all chats" : "Unread only"}
      onClick={() => onChange(!on)}
      className={cn(
        "relative grid h-7 w-7 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        on ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-surface-muted hover:text-foreground",
      )}
    >
      <Mail className="h-4 w-4" aria-hidden />
      {on && <span aria-hidden className="absolute right-1 top-1 h-[7px] w-[7px] rounded-full border-[1.5px] border-surface bg-primary" />}
    </button>
  );
}

/** The Notifications line under the person-chat ⌄ menu (0751 notify_level). */
const NOTIFY_LABEL: Record<"all" | "mentions" | "none", string> = { all: "All", mentions: "Mentions only", none: "Off" };

/** Rows a section shows before "Show all" (user 2026-11-05). */
const SECTION_PEEK = 3;

/** One of the person's own chat-list sections (this browser only). */
type MySection = { id: string; name: string; ids: string[] };

function readSections(key: string): MySection[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v)
      ? v.filter((x): x is MySection => !!x && typeof x.id === "string" && typeof x.name === "string" && Array.isArray(x.ids))
      : [];
  } catch {
    return [];
  }
}

/** A public channel the person is not in: open it to read, or Join. */
function FindChannel({
  ch,
  active,
  onJoin,
  compact = false,
}: {
  ch: ChannelListing;
  active: boolean;
  onJoin: () => void;
  /** The All list's size (2026-11-13): a 32px circle with the channel's letter, like the rows above it. */
  compact?: boolean;
}) {
  return (
    <li className="flex items-center gap-2">
      <Link
        href={`/comms/c/${ch.id}`}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active ? "bg-primary-soft" : "hover:bg-surface-muted",
        )}
      >
        {compact ? (
          <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--chan-pub-bg)] text-xs font-extrabold text-[var(--chan-pub-fg)]">
            {(ch.name.match(/[\p{L}\p{N}]/u)?.[0] ?? "#").toUpperCase()}
          </span>
        ) : (
          <span
            aria-hidden
            style={avatarStyle(ch.name)}
            className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg font-extrabold", AVATAR_TINT)}
          >
            <Hash className="h-5 w-5" />
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <Truncated text={ch.name} className={compact ? "text-[13.5px] font-medium text-foreground" : "text-[15px] font-bold text-heading"} />
          <Truncated
            text={ch.topic ?? ch.department_name ?? "Public channel"}
            className={compact ? "text-[12px] text-muted-foreground" : "text-[13px] text-muted-foreground"}
          />
        </span>
      </Link>
      {/* button-shape: exempt -- WhatsApp's outlined Join pill beside a channel (user 2026-10-31, the Pulse mockup) */}
      <button
        type="button"
        onClick={onJoin}
        className={cn(compact ? "mr-1 h-7 px-3 text-[12px]" : "mr-1 h-8 px-3.5 text-[13px]", "shrink-0 rounded-full border border-[#15603e] font-bold text-[#15603e] hover:bg-[#d9fdd3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-[#7ae3a5] dark:text-[#7ae3a5] dark:hover:bg-[#103529]")}
        aria-label={`Join #${ch.name}`}
      >
        Join
      </button>
    </li>
  );
}

const FILE_TABS: { value: "all" | FileKind; label: string }[] = [
  { value: "all", label: "All" },
  { value: "doc", label: "Documents" },
  { value: "sheet", label: "Sheets" },
  { value: "pdf", label: "PDFs" },
  { value: "image", label: "Images" },
];

/** A file's type tile — the same colours on the list and the file's page. */
export const FILE_TILE: Record<FileKind, [string, string]> = {
  pdf: ["PDF", "bg-[#fde3e0] text-[#b42318] dark:bg-[#3b1d1a] dark:text-[#ff9f94]"],
  sheet: ["XLS", "bg-[#dcf5e8] text-[#137a52] dark:bg-[#12302a] dark:text-[#6fdcaa]"],
  image: ["IMG", "bg-[#ece8ff] text-[#5b4bd6] dark:bg-[#262046] dark:text-[#b4a9ff]"],
  doc: ["DOC", "bg-[#e3ecff] text-[#2f5bd3] dark:bg-[#1d2740] dark:text-[#8aa8ff]"],
  other: ["FILE", "bg-surface-muted text-muted-foreground"],
};

/**
 * Pulse ▸ Files: everything shared in the person's conversations, newest
 * first, in This week / Earlier, with type tabs. A file opens its own page
 * beside the list (/comms/files/<id>), with where it was shared.
 */
function FilesPane({ files, error, activeFileId, now }: { files: PulseFile[] | null; error: string | null; activeFileId: string | null; now: number }) {
  const [tab, setTab] = useState<"all" | FileKind>("all");
  const list = (files ?? []).filter((f) => tab === "all" || f.kind === tab);
  const weekAgo = now - 7 * 86_400_000;
  const recent = list.filter((f) => new Date(f.created_at).getTime() >= weekAgo);
  const older = list.filter((f) => new Date(f.created_at).getTime() < weekAgo);
  const item = (f: PulseFile) => {
    const [tag, tint] = FILE_TILE[f.kind];
    const on = f.id === activeFileId;
    return (
      <li key={f.id}>
        <Link
          href={`/comms/files/${f.id}`}
          aria-current={on ? "page" : undefined}
          className={cn(
            "flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            on ? "bg-primary-soft" : "hover:bg-surface-muted",
          )}
        >
          <span aria-hidden className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[10px] font-extrabold tracking-wide", tint)}>
            {tag}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex items-center gap-2">
              <Truncated text={f.file_name} className="min-w-0 flex-1 text-sm font-bold text-heading" />
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{fmtDate(f.created_at)}</span>
            </span>
            <Truncated
              text={`${fileSize(f.size_bytes)} · ${f.conversation_title}${f.uploaded_by_name ? ` · ${f.uploaded_by_name}` : ""}`}
              className="text-[13px] text-muted-foreground"
            />
          </span>
        </Link>
      </li>
    );
  };
  return (
    <nav className="min-h-0 flex-1 overflow-y-auto border-t border-border px-2 pb-2 pt-1.5" aria-label="Files">
      <div role="group" aria-label="File types" className="mb-1 flex flex-wrap gap-1.5 px-1">
        {FILE_TABS.map((t) => (
          // button-shape: exempt -- the file-type tabs under Pulse ▸ Files, the same outlined pills as the filter row
          <button
            key={t.value}
            type="button"
            aria-pressed={tab === t.value}
            onClick={() => setTab(t.value)}
            className={cn(CHIP, "h-7 px-2.5 text-[13px] max-[420px]:h-7", tab === t.value ? CHIP_ON : CHIP_OFF)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {files === null ? (
        error ? (
          <p className="px-3 py-2 text-[13px] text-danger" role="alert">{error}</p>
        ) : (
          <p className="flex items-center gap-2 px-3 py-2 text-[13px] text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading files…
          </p>
        )
      ) : list.length === 0 ? (
        <div className="mx-4 my-8 flex flex-col items-center gap-2 text-center">
          <span aria-hidden className="flex h-[52px] w-[52px] items-center justify-center rounded-2xl bg-surface-muted text-muted-foreground">
            <FileText className="h-6 w-6" />
          </span>
          <p className="text-[15px] font-bold text-foreground">{tab === "all" ? EMPTY.files[0] : "No files of this type"}</p>
          {tab === "all" && <p className="text-[13px] text-muted-foreground">{EMPTY.files[1]}</p>}
        </div>
      ) : (
        <>
          {recent.length > 0 && (
            <>
              <Caption>This week</Caption>
              <ul className="space-y-0.5">{recent.map(item)}</ul>
            </>
          )}
          {older.length > 0 && (
            <>
              <Caption>Earlier</Caption>
              <ul className="space-y-0.5">{older.map(item)}</ul>
            </>
          )}
        </>
      )}
    </nav>
  );
}

/**
 * One community in the Communities filter, WhatsApp's shape: the community
 * (opens its page), its Announcements, the first two groups of it the person
 * is in, and "View all" when there are more.
 */
function CommunityBlock({
  cm,
  chats,
  activeId,
  activeCommunityId,
  when,
}: {
  cm: CommunitySummary;
  chats: ConversationSummary[];
  activeId: string | null;
  activeCommunityId: string | null;
  when: (iso: string | null) => string;
}) {
  const ann = chats.find((c) => c.id === cm.announcement_id) ?? null;
  const mine = chats.filter((c) => c.community_id === cm.id && !c.is_announcement);
  const shown = mine.slice(0, 2);
  const lit = activeCommunityId === cm.id;
  const sub = (c: ConversationSummary, label: string, icon: ReactNode) => {
    const on = c.id === activeId;
    const unread = on || quiet(c) ? 0 : c.unread_count;
    return (
      <li key={c.id}>
        <Link
          href={`/comms/c/${c.id}`}
          aria-current={on ? "page" : undefined}
          aria-label={`${label}${unread ? `, ${unread} unread` : ""}`}
          className={cn(
            "flex items-center gap-2.5 rounded-xl py-1.5 pl-6 pr-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            on ? "bg-primary-soft" : "hover:bg-surface-muted",
          )}
        >
          {icon}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex items-center gap-2">
              <Truncated text={label} className="min-w-0 flex-1 text-sm font-bold text-heading" />
              <span className={cn("shrink-0 text-xs tabular-nums", unread > 0 ? cn("font-extrabold", UNREAD_TEXT) : "text-muted-foreground")}>
                {when(c.last_message_at)}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <Truncated text={preview(c)} className="min-w-0 flex-1 text-[13px] text-muted-foreground" />
              {unread > 0 && (
                <span aria-hidden className={cn("flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-extrabold tabular-nums", UNREAD_FILL)}>
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
            </span>
          </span>
        </Link>
      </li>
    );
  };
  return (
    <section aria-label={cm.name} className="border-b border-border py-1 last:border-b-0">
      <Link
        href={`/comms/community/${cm.id}`}
        aria-current={lit ? "page" : undefined}
        className={cn(
          "flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          lit ? "bg-primary-soft shadow-[inset_3px_0_0_var(--color-primary)]" : "hover:bg-surface-muted",
        )}
      >
        <CommunityAvatar name={cm.name} />
        <span className="flex min-w-0 flex-1 flex-col">
          <Truncated text={cm.name} className="text-[15px] font-bold text-heading" />
          <span className="text-[13px] text-muted-foreground">
            {cm.group_count} {cm.group_count === 1 ? "group" : "groups"} · {cm.member_count} {cm.member_count === 1 ? "member" : "members"}
          </span>
        </span>
      </Link>
      <ul>
        {ann &&
          sub(
            ann,
            "Announcements",
            <span aria-hidden className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", COMMUNITY_TINT)}>
              <Megaphone className="h-[18px] w-[18px]" />
            </span>,
          )}
        {shown.map((c) => sub(c, c.title, <ChatAvatar c={c} size="sm" />))}
      </ul>
      {cm.group_count > shown.length && (
        <Link
          href={`/comms/community/${cm.id}`}
          className="flex items-center gap-1.5 rounded-xl py-1.5 pl-7 pr-2.5 text-[13px] font-semibold text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight className="h-4 w-4" aria-hidden /> View all {cm.group_count} groups
        </Link>
      )}
    </section>
  );
}

/** "＋ New": a 30px soft-tinted pill on the search row (user 2026-11-05); the open To: screen deepens it. */
const NEW_CHAT =
  "h-[30px] shrink-0 items-center gap-1 rounded-full bg-primary-soft pl-2.5 pr-3 text-[13px] font-bold text-primary transition-colors hover:bg-[color-mix(in_srgb,var(--primary)_20%,var(--surface))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-10 aria-[current=page]:bg-[color-mix(in_srgb,var(--primary)_20%,var(--surface))]";

/**
 * One row of the Shortcuts card: a pill like a chat row, a badge only when there
 * is something. A route (`href`) or a view of this list (`onClick`, a filter).
 */
function Shortcut({
  href,
  onClick,
  icon: Icon,
  label,
  count = 0,
  on = false,
  laptopOnly = false,
}: {
  href?: string;
  onClick?: () => void;
  icon: typeof House;
  label: string;
  count?: number;
  on?: boolean;
  /** Hidden on a phone, where Pulse's bottom bar already carries it. */
  laptopOnly?: boolean;
}) {
  // ONE LINE (user 2026-11-14, artifact "Compact Pulse Shortcuts"): a 30px
  // card, 16px icon beside the word, no "Caught up" — a count is a small badge
  // at the right, and only while there is something new.
  const cls = cn(
    // A ROW ON A LAPTOP (user 2026-11-14, artifact "Pulse Laptop Sidebar"):
    // icon in the 20px column, full word, count at the right — never cut.
    // COMPACT ON A PHONE TOO (user 2026-11-14, screenshot 123339: "compacted"):
    // the three tall cards became one-line chips — icon, word, badge — 36px high.
    // NO BOX ON A LAPTOP, WHITE ONLY ON HOVER (user 2026-11-18, laptop
    // screenshot: "white background remove, mouse hover panna thaan white").
    // The phone chip's border and fill are written max-md: only, so on a
    // laptop there is nothing for an md: override to lose against.
    "flex h-[30px] w-full items-center gap-1.5 rounded-md px-2 text-left text-[13px] transition-colors md:h-[34px] md:gap-3.5 md:text-[15px] max-md:h-9 max-md:gap-1.5 max-md:rounded-lg max-md:border max-md:px-2.5 max-md:text-[14px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    on
      ? "font-bold max-md:border-primary max-md:bg-primary-soft max-md:text-primary md:bg-primary md:text-primary-foreground"
      : "bg-transparent text-foreground max-md:border-border max-md:bg-surface max-md:hover:bg-surface-muted md:hover:bg-white dark:md:hover:bg-surface-muted",
  );
  const body = (
    <>
      <Icon className={cn("h-4 w-4 shrink-0 md:mx-0.5", on ? "max-md:text-primary md:text-primary-foreground" : "text-foreground")} strokeWidth={1.8} aria-hidden />
      <Truncated text={label} className="min-w-0 flex-1" />
      {count > 0 && (
        <span aria-hidden className={cn("h-[18px] min-w-[18px] shrink-0 rounded-full px-1.5 text-center text-[11px] font-bold leading-[18px] tabular-nums", UNREAD_FILL)}>
          {count > 99 ? "99+" : count}
        </span>
      )}
    </>
  );
  const name = count > 0 ? `${label}, ${count}` : label;
  return (
    <li className={cn("max-md:min-w-0 max-md:flex-1", laptopOnly && "max-md:hidden")}>
      {href ? (
        <Link href={href} aria-current={on ? "page" : undefined} aria-label={name} className={cls}>
          {body}
        </Link>
      ) : (
        // button-shape: exempt -- a Shortcuts row (a list item that opens a view), drawn like the chat rows beside it
        <button type="button" onClick={onClick} aria-label={name} className={cls}>
          {body}
        </button>
      )}
    </li>
  );
}

function Caption({ children }: { children: string }) {
  return <p className="px-3 pb-1 pt-1 text-xs font-bold uppercase tracking-[0.06em] text-muted-foreground">{children}</p>;
}

/** A draft as one line: formatting markers dropped, line breaks as spaces. */
function draftLine(text: string): string {
  return text
    .replace(/<@[0-9a-f-]{36}>/gi, "@…")
    .replace(/\*\*|__|~~|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** What a row's second line says: the last message, WhatsApp's way. */
export function preview(c: ConversationSummary): string {
  const name = c.last_author_name;
  const who = name === "You" ? "You: " : c.kind !== "direct" && name ? `${name.split(/[\s.]+/)[0]}: ` : "";
  if (c.last_deleted) return `${who}This message was deleted`;
  if (c.last_body) return `${who}${c.last_body.replace(/<@[0-9a-f-]{36}>/gi, "@…").replace(/<rec:[a-z_]+:[0-9a-f-]{36}>/gi, "[record]")}`;
  if (c.last_has_file) return `${who}Attachment`;
  return c.kind === "direct" ? "No messages yet" : `${c.member_count} members`;
}

export function ChatAvatar({ c, size }: { c: ConversationSummary; size: "row" | "sm" | "md" | "lg" | "compact" }) {
  const userPhoto = useUserPhoto(c.kind === "direct" ? c.other_user_id : null);
  // 0839: a channel's own profile photo, when one is set.
  const channelPhoto = useChannelPhoto(c.kind === "channel" ? c.id : null);
  const photo = userPhoto ?? channelPhoto;
  const channel = c.kind === "channel";
  // A CHANNEL SHOWS ITS LETTER, NOT A "#" (user 2026-11-04), the same as the
  // sidebar's ChannelAvatar; a private one keeps a small lock on the corner.
  // An announcement channel keeps its megaphone — that says what it is FOR.
  const Icon = c.is_announcement ? Megaphone : c.kind === "group" && !c.name ? Users : null;
  const letter = channel ? (c.title.match(/[\p{L}\p{N}]/u)?.[0] ?? "#").toUpperCase() : null;
  // PUBLIC = GREEN CIRCLE, PRIVATE = AMBER SQUARE (user 2026-11-13, option B):
  // the kind of channel is told by shape AND colour, so it reads without the
  // corner lock it used to need. A channel photo keeps the same shape.
  const isPrivateChannel = channel && c.visibility === "private";
  const box = (
    <span
      aria-hidden
      style={channel ? undefined : avatarStyle(c.title)}
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden font-extrabold",
        channel
          ? isPrivateChannel
            ? "bg-[var(--chan-pri-bg)] text-[var(--chan-pri-fg)]"
            : "bg-[var(--chan-pub-bg)] text-[var(--chan-pub-fg)]"
          : AVATAR_TINT,
        size === "row"
          ? "h-5 w-5 text-[9px] max-md:h-6 max-md:w-6 max-md:rounded-[6px] max-md:text-[10px]"
          : size === "compact" ? "h-[38px] w-[38px] text-[13px] max-md:h-10 max-md:w-10 max-md:text-sm" : size === "sm" ? "h-9 w-9 text-sm" : size === "lg" ? "h-11 w-11 text-sm" : "h-[50px] w-[50px] text-[17px]",
        size === "row"
          ? "rounded-md"
          : c.kind === "direct" || (channel && !isPrivateChannel)
          ? "rounded-full"
          : size === "md" ? "rounded-[15px]" : "rounded-xl",
      )}
    >
      {photo ? <PhotoImg src={photo} /> : Icon ? <Icon className="h-5 w-5" /> : (letter ?? initials(c.title.replace(/^#/, "")))}
    </span>
  );
  // The online dot on a direct chat (user 2026-11-12, option C).
  if (c.kind === "direct") return <WithPresence userId={c.other_user_id} size={size === "row" || size === "compact" ? "sm" : "md"}>{box}</WithPresence>;
  return box;
}

/**
 * One chat card: avatar, name and time, a Group / Channel tag, the last
 * message, the star and the unread count. No star / archive buttons on the
 * row (user 2026-11-02) — favourite and archive live in the open chat's menu.
 */
type Rank = "up" | "unread" | "rest";
/** Where the open channel sat when it was opened — held until another chat opens. */
type HeldPlace = { id: string | null; rank: Rank; at: number };
const lastAt = (c: ConversationSummary) => (c.last_message_at ? Date.parse(c.last_message_at) : 0);
/** A channel's bucket as it reads to someone who has NOT opened it yet. */
function channelRank(c: ConversationSummary): Rank {
  return tagged(c, null) ? "up" : unreadChannel(c, null) ? "unread" : "rest";
}

/** A channel that @mentions you, while it is not the open one. */
function tagged(c: ConversationSummary, activeId: string | null | undefined): boolean {
  return c.kind === "channel" && c.id !== activeId && c.mention_count > 0;
}

/** A channel with an unread message of any kind, while it is not the open one (a muted one never lifts). */
function unreadChannel(c: ConversationSummary, activeId: string | null | undefined): boolean {
  return c.kind === "channel" && c.id !== activeId && !quiet(c) && c.unread_count > 0;
}

const quiet = chatIsMuted;

/**
 * Pinned channels first (as they came), then channels that mention you, then
 * channels with any other unread message (latest activity first within each),
 * then every read channel A to Z.
 *
 * A NORMAL MESSAGE LIFTS TOO (user 2026-11-18, screenshot: "normal msg pannalum
 * bold and top la varanum"). 2026-11-17 ("Pulse Channel Order") had made only
 * an @mention move a channel, so a bold unread channel such as Test3 stayed
 * down in its A-to-Z place. Read channels keep A to Z, so the list still does
 * not reshuffle on every message you have already seen.
 */
function liftMentioned(list: ConversationSummary[], activeId: string | null | undefined, held?: HeldPlace): ConversationSummary[] {
  // The open channel keeps the bucket and time it had when it was opened (see `held`).
  const keep = (c: ConversationSummary) => !!held && held.id === c.id;
  const time = (c: ConversationSummary) => (keep(c) ? held!.at : lastAt(c));
  const rank = (c: ConversationSummary): Rank =>
    keep(c) ? held!.rank : tagged(c, activeId) ? "up" : unreadChannel(c, activeId) ? "unread" : "rest";
  const pinned = list.filter((c) => c.pinned);
  const loose = list.filter((c) => !c.pinned);
  const up = loose.filter((c) => rank(c) === "up").sort((a, b) => time(b) - time(a));
  const unread = loose.filter((c) => rank(c) === "unread").sort((a, b) => time(b) - time(a));
  const az = (a: ConversationSummary, b: ConversationSummary) =>
    a.title.replace(/^#/, "").localeCompare(b.title.replace(/^#/, ""), undefined, { sensitivity: "base", numeric: true });
  const rest = loose.filter((c) => rank(c) === "rest");
  // "MUTE AND HIDE" SINKS (0942): a muted channel sits under every other read
  // channel, greyed, still A to Z among the muted. An @mention still lifts it.
  return [...pinned, ...up, ...unread, ...rest.filter((c) => !quiet(c)).sort(az), ...rest.filter(quiet).sort(az)];
}

function Row({
  c,
  when,
  active,
  community,
  menu,
  sectioned = false,
  draft = null,
  unsent = null,
}: {
  c: ConversationSummary;
  when: string;
  active: boolean;
  /** The text left unsent in this chat's box (lib/comms/drafts.ts), or null. */
  draft?: string | null;
  /** A message of mine here that has not gone: said under the name, like a draft. */
  unsent?: OutboxStatus | null;
  /** Under a Groups / Channels heading: the heading says the kind, so the row drops its Group / Channel tag. */
  sectioned?: boolean;
  /** 0775: the community this group is in — its name replaces the Group tag. */
  community: string | null;
  /** The ⌄ menu's items (ConversationList's `rowMenu`). */
  menu: DropdownItem[];
}) {
  // On a touch phone the ⌄ is hover-only, so a LONG-PRESS opens its actions (chat-row-sheet.tsx).
  const hold = useRowHold();
  const unread = active || quiet(c) ? 0 : c.unread_count;
  // A channel's count says WHY it is lit (artifact "Channel Unread Rules"): a
  // red "@ n" for mentions of you, a grey count for plain unread messages.
  // Person and group chats keep the one theme-coloured count.
  const mentions = c.kind === "channel" && !active ? c.mention_count : 0;
  const label = c.kind === "direct" ? nameCase(c.title) : c.title.replace(/^#/, "");
  const tag = c.is_announcement
    ? "Announcements"
    : community
      ? community
      : sectioned
        ? null
        : c.kind === "group"
          ? "Group"
          : c.kind === "channel"
            ? "Channel"
            : null;
  return (
    // data-unread: what the "↓ N more unread" pill counts (ConversationList).
    <li data-unread={unread > 0 || mentions > 0 ? "" : undefined} className="group/row relative flex items-center">
      <Link
        href={`/comms/c/${c.id}`}
        {...hold.props}
        aria-current={active ? "page" : undefined}
        aria-label={`${label}${unread ? `, ${unread} unread` : ""}${c.mention_count && !active ? `, ${c.mention_count} mentioning you` : ""}${c.favorite ? ", favourite" : ""}${draft ? ", draft" : ""}${unsent === "failed" ? ", message not sent" : unsent ? ", message still sending" : ""}`}
        // ONE LINE, A PILL (user 2026-11-05, chat-app mockup): avatar, name,
        // marks, count and time on a single 36px row; 44px on a phone for the thumb.
        className={cn(
          // SLACK ROWS, COMPACT (user 2026-11-14, artifact "Pulse Type and Spacing", compact row):
          // 32px tall (40px on a phone, for the thumb), 10px icon to name.
          // LAPTOP, ONE NEAT COLUMN (user 2026-11-14, artifact "Pulse Laptop
          // Sidebar"): 30px rows, every icon in one 20px column 12px in, every
          // name 42px in; the open chat a filled theme-colour row.
          // Phone: no iOS link preview or text selection on a held row — the hold is ours.
          "max-md:select-none max-md:[-webkit-touch-callout:none]",
          "flex min-w-0 flex-1 items-center gap-2.5 rounded-lg pl-2 pr-2 transition-colors md:gap-3.5 md:rounded-md max-md:gap-5 max-md:rounded-none max-md:px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          // A row with a draft grows to two lines (the "Draft: …" line below); every other row keeps its height.
          // SLACK'S GAP (user 2026-11-28, screenshot of Slack's list: "chat list
          // intha mari gap venum", then "apply mobile view and laptop view").
          // Phone: 40px rows, the icon in a 24px column 16px in, the name 60px
          // in. Laptop: 34px rows, 14px icon to name, the name 46px in. Each is
          // the same as its section heading's words (FoldToggle), so names and
          // headings line up. Reverses 2026-11-14's compact 36px / 30px rows.
          draft || unsent ? "py-1" : "h-8 md:h-[34px] max-md:h-10",
          // The row stays lit while its ⌄ menu is open (artifact "row ⌄ on hover").
          active ? "bg-primary-soft md:bg-primary" : "hover:bg-surface-muted group-has-[[aria-expanded=true]]/row:bg-surface-muted",
          quiet(c) && !active && "opacity-60",
        )}
      >
        {/* A CHANNEL IS A # AGAIN, a private one a lock (user 2026-11-14,
            artifact "Pulse Type and Spacing") — this replaces the letter
            avatar of 2026-11-04 in the list. An announcement channel keeps
            its megaphone avatar. */}
        {c.kind === "channel" && !c.is_announcement ? (
          <span className="flex h-5 w-5 shrink-0 items-center justify-center max-md:h-6 max-md:w-6">
            {c.visibility === "private" ? (
              <Lock className={cn("h-4 w-4 max-md:h-5 max-md:w-5", active ? "text-foreground md:text-primary-foreground" : (unread > 0 || mentions > 0) ? "text-foreground [&>rect]:fill-current" : "text-muted-foreground")} strokeWidth={(unread > 0 || mentions > 0) && !active ? 2.4 : 2} aria-label="Private" />
            ) : (
              <Hash className={cn("h-[17px] w-[17px] max-md:h-[21px] max-md:w-[21px]", active ? "text-foreground md:text-primary-foreground" : (unread > 0 || mentions > 0) ? "text-foreground" : "text-muted-foreground")} strokeWidth={(unread > 0 || mentions > 0) && !active ? 2.6 : 2} aria-hidden />
            )}
          </span>
        ) : (
          <ChatAvatar c={c} size="row" />
        )}
        {/* DRAFT: A SECOND LINE (user 2026-11-21, artifact "Pulse – Drafts on
            the laptop", option B — WhatsApp's way, laptop and phone alike):
            "Draft: …" in green under the name, only on a row that has one.
            Never on the open chat — its box already shows the text. */}
        <span className="flex min-w-0 flex-1 flex-col">
          <Truncated
            text={label}
            className={cn(
              // SLACK-STYLE LETTERS, COMPACT (user 2026-11-14, artifact "Pulse Type and Spacing", compact row):
              // 15px / 20px, regular when read, bold when unread.
              "min-w-0 text-[15px] leading-5 max-md:text-[16px] max-md:leading-5",
              active ? "font-bold max-md:text-primary md:text-primary-foreground" : unread > 0 || mentions > 0 ? "font-extrabold text-heading" : "font-normal text-foreground",
            )}
          />
          {unsent && <MessageStatus status={unsent} className="text-[13px] leading-[18px]" />}
          {draft && !unsent && (
            <span className="flex min-w-0 items-baseline gap-1 text-[13px] leading-[18px]">
              <span className="shrink-0 font-semibold text-success">Draft:</span>
              <Truncated text={draftLine(draft)} className="min-w-0 flex-1 text-muted-foreground" />
            </span>
          )}
        </span>
        {tag && (
          // A community's name can be long; it is cut at 40% of the row and
          // reads whole on hover / press (Truncated).
          <Truncated
            text={tag}
            className={cn(
              "max-w-[40%] shrink-0 rounded px-1.5 text-[10px] font-extrabold",
              c.is_announcement || community
                ? COMMUNITY_TINT
                : tag === "Group"
                  ? "bg-[color-mix(in_srgb,#6c5ce7_14%,var(--surface))] text-[#5b4bd6] dark:text-[#b4a9ff]"
                  : "bg-primary-soft text-primary",
            )}
          />
        )}
        {c.kind !== "channel" && c.mention_count > 0 && !active && (
          <span className={cn("shrink-0 text-xs font-extrabold", UNREAD_TEXT)} aria-hidden>
            @
          </span>
        )}
        {quiet(c) && <BellOff className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="Muted" />}
        {c.pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="Pinned" />}
        {c.favorite && <Star className="h-3.5 w-3.5 shrink-0 fill-[#f2a541] text-[#f2a541]" aria-hidden />}
        {/* TIME ON TOP, COUNT BENEATH (user 2026-11-05, artifact "unread count
            under the time"): a small right-hand stack, the badge's slot kept
            empty on a read chat so every time lines up. */}
        {/* NO TIME ON A LAPTOP (user 2026-11-14, artifact "Pulse Laptop
            Sidebar", Slack's list): unread is the bold name and the count,
            centred on the row. THE PHONE FOLLOWED (user 2026-11-14, artifact
            "Pulse Mobile List", option B): no time, a 20px count, 36px rows of
            16px names (compacted same day from 42px: "please compacted in mobile view") — dark when read, extra bold when unread, a filled lock on
            an unread private channel. The laptop took the same weights (same day:
            "also this in computer laptop view") at its own 30px / 15px size and
            an 18px count. */}
        <span className="flex shrink-0 flex-row items-center">
          {/* The time never hides now: the ⌄ moved to the line below it. */}
          <span
            className={cn(
              "hidden h-3.5 text-[11px] leading-[14px] tabular-nums",
              unread > 0 ? cn("font-extrabold", UNREAD_TEXT) : "font-medium text-muted-foreground",
            )}
          >
            {when}
          </span>
          <span className="flex h-4 items-center gap-0.5 md:h-[18px] max-md:h-5">
            {/* A CHANNEL COUNTS ONLY MENTIONS (user 2026-11-17, artifact
                "Channel Mention Count": "normal message count visible aaga
                koodathu, mention mattum count"). A plain unread channel is
                bold and nothing more; the grey count it had is withdrawn.
                Direct messages and groups keep their unread count. */}
            {(mentions > 0 || (unread > 0 && c.kind !== "channel")) && (
              <span
                className={cn(
                  "flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-extrabold tabular-nums md:h-[18px] md:min-w-[18px] md:px-1.5 md:text-[11px] max-md:h-5 max-md:min-w-5 max-md:px-1.5 max-md:text-[11px]",
                  mentions > 0 ? "bg-danger-solid text-white" : UNREAD_FILL,
                )}
                aria-hidden
              >
                {mentions > 0 ? `@ ${mentions > 99 ? "99+" : mentions}` : unread > 99 ? "99+" : unread}
              </span>
            )}
            {/* The ⌄'s slot: zero wide at rest, 20px while the row is hovered,
                focused or its menu is open — so the count steps left and the ⌄
                (a sibling of the link, below) sits in the gap. */}
            <span
              aria-hidden
              className="w-0 transition-[width] md:group-focus-within/row:w-4 md:group-hover/row:w-4 md:group-has-[[aria-expanded=true]]/row:w-4 [@media(hover:none)]:md:w-4 max-md:group-focus-within/row:w-7 max-md:group-hover/row:w-7 max-md:group-has-[[aria-expanded=true]]/row:w-7"
            />
          </span>
        </span>
      </Link>
      {/* WHATSAPP'S ⌄ (user 2026-11-05, artifact "row ⌄ on hover, beside the
          count"): a plain grey arrow on the SECOND line, right of the unread
          count, shown on hover / focus / while its menu is open; the time above
          stays. A sibling of the link, never inside it, so opening the menu
          never opens the chat. It sits over the slot the link opens for it. */}
      {/* HOVER ONLY, AT EVERY WIDTH (user 2026-11-24: "mouse hover pannaa mattum varanum,
          mobile view"). A narrow window with a mouse shows the ⌄ on hover, 32px to
          click. A touch phone has no hover, so there the ⌄ is not rendered at all —
          an invisible button would still catch taps meant for the chat — and the
          long-press sheet (useRowHold) is the way to the same actions. A touch
          TABLET (md and up) keeps its ⌄ shown, as before. */}
      <div className="absolute right-2 top-1/2 -translate-y-1/2 opacity-0 transition-opacity focus-within:opacity-100 group-hover/row:opacity-100 has-[[aria-expanded=true]]:opacity-100 md:[@media(hover:none)]:opacity-100 max-md:[@media(hover:none)]:hidden">
        <DropdownMenu
          label={`Actions for ${label}`}
          trigger={<ChevronDown className="h-3.5 w-3.5 max-md:h-[18px] max-md:w-[18px]" aria-hidden />}
          triggerClassName="inline-flex h-4 w-4 max-md:h-8 max-md:w-8 items-center justify-center rounded-md text-muted-foreground group-has-[[aria-current=page]]/row:text-primary-foreground hover:bg-surface-muted hover:text-foreground aria-[expanded=true]:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          items={menu}
          // Compact (user 2026-11-04): still wide enough for "Remove from favourites".
          compact
          menuWidth={196}
        />
      </div>
      <ChatRowSheet open={hold.open} title={label} items={menu} onClose={hold.close} />
    </li>
  );
}

/**
 * WhatsApp's long-press on a chat, for phones only (below md). On a touch phone
 * the row's ⌄ is not shown (it is hover-only), so this is the way to its actions. 450ms without moving more than 8px opens the row's actions;
 * the click that ends the hold is swallowed so the chat does not also open,
 * and a scroll (finger moving) cancels it. Android fires `contextmenu` on a
 * long-press, which is refused on a phone so the browser's own menu does not
 * appear over ours. A laptop is untouched: no touch, no hold, the ⌄ as before.
 */
function useRowHold() {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const phone = () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };
  const close = useCallback(() => setOpen(false), []);
  return {
    open,
    close,
    props: {
      onTouchStart: (e: React.TouchEvent) => {
        fired.current = false;
        if (!phone() || e.touches.length !== 1) return;
        start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        timer.current = setTimeout(() => {
          timer.current = null;
          fired.current = true;
          navigator.vibrate?.(12);
          setOpen(true);
        }, 450);
      },
      onTouchMove: (e: React.TouchEvent) => {
        const s0 = start.current;
        if (!s0) return;
        const t = e.touches[0];
        if (Math.abs(t.clientX - s0.x) > 8 || Math.abs(t.clientY - s0.y) > 8) cancel();
      },
      onTouchEnd: cancel,
      onTouchCancel: cancel,
      onClick: (e: React.MouseEvent) => {
        if (fired.current) {
          e.preventDefault();
          fired.current = false;
        }
      },
      onContextMenu: (e: React.MouseEvent) => {
        if (phone()) e.preventDefault();
      },
    },
  };
}
