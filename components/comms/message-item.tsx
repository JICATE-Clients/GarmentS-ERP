"use client";

import {
  MentionList,
  mentionAnchor,
  mentionBest,
  mentionCandidates,
  mentionOftenCount,
  textareaCaret,
  useFrequentMentions,
  type MentionAt,
} from "./mention-list";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import {
  BellPlus,
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCheck,
  ChevronDown,
  Copy,
  Forward,
  Hash,
  Info,
  MessageSquareReply,
  Pencil,
  Pin,
  PinOff,
  Reply,
  Share2,
  Smile,
  SmilePlus,
  Trash2,
} from "lucide-react";
import { useModalGuard } from "@/lib/reload-guard";
import { PhotoImg, useUserPhoto } from "./person-photo";
import { Button } from "@/components/ui/button";
import { DropdownMenu, type DropdownItem } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { MESSAGE_MAX, mentionToken, plainText, withMemberMentions, type CommAttachment, type CommMember, type CommMessage } from "@/lib/comms/types";
import { cn } from "@/lib/utils";
import { keepInside } from "@/lib/comms/keep-inside";
import { MessageBody, clockTime, editedTimeLabel, initials } from "./message-body";
import { Tooltip } from "@/components/ui/tooltip";
import { AVATAR_TINT, avatarStyle } from "./conversation-list";
import { EmojiPicker } from "./emoji-picker";
import { ReactionsPanel } from "./reactions-panel";
import { MessageAttachments } from "./message-attachments";
import { ContactCard, EventCard, PollCard } from "./message-cards";
import { cardKind, contactOf } from "@/lib/comms/cards";
import { emojiName } from "@/lib/comms/emoji";
import { reactorNames } from "@/lib/comms/reactions";
import { useSwipeReply } from "./use-swipe-reply";

export type MessageActions = {
  onReply?: (m: CommMessage) => void;
  /** 0876: swipe right to quote this message in the chat's box (WhatsApp's
   *  reply). Only the main chat passes it; a thread does not. */
  onQuote?: (m: CommMessage) => void;
  /** 0876: tap a quote — scroll to the message it quotes and flash it. */
  onJumpToQuote?: (id: string) => void;
  /** 0872: open the thread a "replied to a thread" message came from (`m.thread_ref`). */
  onOpenThread?: (m: CommMessage) => void;
  /** Set the caller's `emoji` on this message to `on` (0760 — a set, not a flip). */
  onReact?: (m: CommMessage, emoji: string, on: boolean) => void;
  onSave?: (m: CommMessage) => void;
  /** 0934: bring this message back at a chosen time (reminder-sheet.tsx). */
  onRemind?: (m: CommMessage) => void;
  onPin?: (m: CommMessage) => void;
  onEdit?: (m: CommMessage, body: string) => Promise<boolean>;
  onDelete?: (m: CommMessage) => void;
  /** DELETE ONLY WHERE YOU MAY DELETE FOR EVERYONE (user 2026-11-20, artifact
   *  "Pulse – Delete own only"): your own message, or a group admin's in their
   *  group. Absent = Delete on every message. */
  mayDelete?: (m: CommMessage) => boolean;
  onOpenFile: (a: CommAttachment) => void;
  /** 0812: forward this message's photos to other chats (the forward sheet). */
  onForward?: (m: CommMessage) => void;
  /** Share this message's files and text to another app (lib/comms/share-file.ts). */
  onShare?: (m: CommMessage) => void;
  /** Whether Share is offered on this message (browser can share; not a card, not deleted, not empty). */
  mayShare?: (m: CommMessage) => boolean;
  /** 0776: a poll / event the server just re-read (a vote, an answer) replaces the one on screen. */
  onReplace?: (m: CommMessage) => void;
  /** Message info (user 2026-11-14): who has read one of MY messages. */
  onInfo?: (m: CommMessage) => void;
  /** PHONE PRESS-AND-HOLD SELECTS (user 2026-11-20, artifact "Pulse – Select
   *  messages", WhatsApp's way): when set, a hold starts Select messages with
   *  this message instead of opening the action sheet. The thread panel passes
   *  nothing and keeps the sheet. */
  onSelect?: (m: CommMessage) => void;
};

/**
 * One message row. Grouped under the previous one (no avatar / name line) when
 * the same person wrote it within five minutes — the shape every team chat
 * uses, and what keeps a back-and-forth readable.
 *
 * ACTIONS LIVE IN A ⌄ MENU, WHATSAPP'S WAY (user 2026-11-02, screenshots
 * 151645 / 151550 / 152635: "remove this message mouse hover … give dropdown").
 * The seven-icon bar that floated over the message above is gone. A small V
 * sits after the time inside the bubble (top-right of a channel row) and opens
 * Reply · Copy · React · Pin · Save · Edit · Delete. Its space is ALWAYS kept
 * and only its opacity changes on hover or focus, so nothing in the chat moves
 * as the mouse passes over ("keep the chat fixed in place"). On a touch screen
 * there is no hover, so it is always shown.
 */
/** WhatsApp's six quick reactions; the ＋ opens the full list. All six are in ALLOWED_EMOJI. */
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

function isImage(mime: string): boolean {
  return mime.toLowerCase().startsWith("image/");
}

export function MessageItem({
  message: m,
  grouped,
  names,
  meId,
  canAct,
  actions,
  highlight = false,
  bubble = null,
  seen = false,
  ticks = false,
  quickEdit = false,
  editRequest = 0,
  selecting = false,
  onEditDone,
  memberIds,
  members,
  alsoSentLabel,
}: {
  /** The chat's members — the @ list in the edit box (user 2026-11-20,
   *  artifact "Pulse – @ while editing"). Absent: editing offers no list. */
  members?: CommMember[];
  /** In a thread: the line a reply that was also sent to the chat carries (0872). */
  alsoSentLabel?: string;
  message: CommMessage;
  grouped: boolean;
  names: Map<string, string | null>;
  /** Active members of the chat — a poll's "Not voted yet" (View votes). Absent outside the main list. */
  memberIds?: string[];
  meId: string;
  /** Active member: may react, pin, reply. */
  canAct: boolean;
  actions: MessageActions;
  /** 0762: the message a search result or saved item opened — flashed once. */
  highlight?: boolean;
  /** Draw as a chat bubble (Pulse's direct and group chats); null = a channel row. */
  bubble?: "direct" | "group" | null;
  /** On a message the viewer sent: every other member has read it (two blue ticks). */
  seen?: boolean;
  /** A flat row in a direct or group chat: the sent / seen ticks at the row's
   *  end on the viewer's own messages (a bubble carries them in its time line). */
  ticks?: boolean;
  /** THE THREAD'S EDIT (user 2026-11-05, the "Edit and Delete in a thread"
   *  artifact): a ✎ beside the time on the viewer's own message (shown on
   *  hover, like the ⌄), and "Edit message" first in the ⌄ menu. */
  quickEdit?: boolean;
  /** Bump to open this message's edit box from outside (↑ in an empty box). */
  editRequest?: number;
  /** The chat is selecting messages: the finger that made the hold must not also swipe to reply. */
  selecting?: boolean;
  /** The edit box closed — saved or cancelled — so the caller can put the
   *  cursor back in its own box. */
  onEditDone?: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  // A new `editRequest` opens the box. Adjusted during render (React's
  // "storing information from previous renders"), not in an effect.
  const [seenRequest, setSeenRequest] = useState(editRequest);
  if (editRequest !== seenRequest) {
    setSeenRequest(editRequest);
    if (editRequest > 0) setEditing(true);
  }
  // WHATSAPP'S BAR FIRST (user 2026-11-17, artifact "Pulse Quick Reactions"):
  // React opens the six quick emoji and ＋; only ＋ opens the full picker.
  const [reacting, setReacting] = useState<false | "quick" | "full">(false);
  // The chip whose "who reacted" panel is open (reactions-panel.tsx).
  const [whoAt, setWhoAt] = useState<HTMLElement | null>(null);
  const [pickerAnchor, setPickerAnchor] = useState<HTMLSpanElement | null>(null);
  // A channel row's ☺ · ↩ · ⌄ group: its quick bar opens beside it.
  const [toolsEl, setToolsEl] = useState<HTMLSpanElement | null>(null);
  // WhatsApp's smiley beside the bubble on hover: its own picker, anchored to it.
  const authorPhoto = useUserPhoto(m.author_id);
  const replierPhoto = useUserPhoto(m.last_reply_author_id);
  const [hoverReact, setHoverReact] = useState<HTMLButtonElement | null>(null);
  // The quick bar (👍 ❤️ 😂 😮 😢 🙏 ＋) the smiley opens, WhatsApp-style.
  const [quick, setQuick] = useState(false);
  // PHONE: press and hold a bubble → a sheet with the quick bar and the actions
  // (user 2026-11-03, the mobile reactions artifact). There is no hover on touch.
  const [sheet, setSheet] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdFired = useRef(false);
  const holdStart = useRef<{ x: number; y: number } | null>(null);
  // PHONE TAP (user 2026-11-04, the Pulse hover-react board): a short tap on a
  // bubble shows its ⌄ and smiley, the touch stand-in for hover; a tap anywhere
  // else hides them again. Press and hold still opens the sheet.
  // A CHANNEL ROW TOO (user 2026-11-19, artifact "Pulse Mobile Reactions"): a
  // touch on the row is its hover — ☺ ↩ ⌄ show on that one row only, and a
  // touch elsewhere or a scroll of the pane hides them. At rest a phone shows
  // no icon on any row (the always-visible ⌄ is gone).
  const [tapped, setTapped] = useState(false);
  // SWIPE TO REPLY (0876, user 2026-11-21): the row slides right and ↩ comes in.
  const swipeOn = !!actions.onQuote && canAct && !m.deleted_at && !m.parent_id && m.kind === "message" && !editing && !selecting;
  const { ref: rowRef, iconRef: swipeIconRef } = useSwipeReply(swipeOn, () => {
    setTapped(false);
    actions.onQuote?.(m);
  });
  useEffect(() => {
    if (!tapped) return;
    const onDown = (e: PointerEvent) => {
      if (!rowRef.current?.contains(e.target as Node)) setTapped(false);
    };
    // A scroll inside the row (the emoji picker's list) is not leaving it.
    const onScroll = (e: Event) => {
      if (!rowRef.current?.contains(e.target as Node)) setTapped(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [tapped, rowRef]);
  useModalGuard(sheet);
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setSheet(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet]);

  // The text as the reader sees it — @Name, never the <@uuid> token.
  function copy() {
    const text = plainText(m.body, names);
    if (!navigator.clipboard) {
      toast.error("Copying is not available in this browser.");
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => toast.success("Message copied."),
      () => toast.error("The message could not be copied."),
    );
  }
  const mine = m.author_id === meId;
  const deleted = !!m.deleted_at;
  // 0776 — the 📎 cards (lib/comms/cards.ts). A card is never edited as text.
  const card = deleted ? null : cardKind(m.body);
  const contact = card === "contact" ? contactOf(m.body) : null;
  const sticker = card === "sticker";
  const author = m.author_name ?? (m.author_id ? "Former user" : "System");
  const replier = (m.last_reply_author_id && names.get(m.last_reply_author_id)) || "Former user";
  // 0872: the first words of the thread this message was also sent from.
  const threadRef = m.thread_ref ?? null;
  const threadSnippet = threadRef
    ? plainText(threadRef.parent_body, names).replace(/\s+/g, " ").trim().slice(0, 80) || "a deleted message"
    : "";

  const canEdit = mine && canAct && !!actions.onEdit && !card && !deleted;
  // FORWARD ANY MESSAGE (user 2026-11-20, artifact "Pulse – Forward any
  // message"; photos only since 2026-11-05): the menu offers it on text, files
  // and photos alike. Not on a poll or event card — those belong to their chat.
  // The round hover ↪ beside the bubble stays a PHOTO affordance, as WhatsApp's is.
  const canForward = !deleted && !editing && !!actions.onForward && !card && (!!m.body || m.attachments.length > 0);
  const canForwardPhoto = canForward && m.attachments.some((a) => isImage(a.mime_type));
  const menuItems: DropdownItem[] =
    deleted || editing
      ? []
      : [
          // MESSAGE INFO FIRST, ON MY OWN MESSAGES ONLY (user 2026-11-14,
          // WhatsApp's order): who has read it, and when it was delivered.
          // EDIT FIRST ON MY OWN MESSAGE (user 2026-11-21, Pulse feedback:
          // "editing an already sent message is difficult") — it sat near the
          // bottom, under Pin and Save, and was missed.
          ...(canEdit ? [{ label: "Edit message", icon: Pencil, onClick: () => setEditing(true) }] : []),
          ...(mine && actions.onInfo ? [{ label: "Message info", icon: Info, onClick: () => actions.onInfo!(m) }] : []),
          ...(canAct && actions.onReply && !m.parent_id
            ? [{ label: "Reply in thread", icon: MessageSquareReply, onClick: () => actions.onReply!(m) }]
            : []),
          ...(m.body ? [{ label: "Copy", icon: Copy, onClick: copy }] : []),
          ...(canForward ? [{ label: "Forward", icon: Forward, onClick: () => actions.onForward!(m) }] : []),
          // ⌄ ▸ Share (user 2026-11-21): to WhatsApp / Gmail / any app, as the phone's hold → ⋮ ▸ Share.
          ...(actions.onShare && actions.mayShare?.(m) ? [{ label: "Share", icon: Share2, onClick: () => actions.onShare!(m) }] : []),
          ...(canAct && actions.onReact ? [{ label: "React", icon: SmilePlus, onClick: () => setReacting("quick") }] : []),
          ...(canAct && actions.onPin
            ? [{ label: m.pinned ? "Unpin" : "Pin", icon: m.pinned ? PinOff : Pin, onClick: () => actions.onPin!(m) }]
            : []),
          ...(actions.onSave
            ? [{ label: m.saved ? "Unsave" : "Save", icon: m.saved ? BookmarkCheck : Bookmark, onClick: () => actions.onSave!(m) }]
            : []),
          ...(actions.onRemind ? [{ label: "Add a reminder", icon: BellPlus, onClick: () => actions.onRemind!(m) }] : []),
          // Delete was on EVERY message (2026-11-04), as Delete for me on
          // someone else's. Since 2026-11-20 ("Pulse – Delete own only") it is
          // offered only where `mayDelete` says yes — own messages, or a group
          // admin's — and the dialog there still offers both choices.
          ...(actions.onDelete && (!actions.mayDelete || actions.mayDelete(m))
            ? [{ label: "Delete", icon: Trash2, danger: true, separatorBefore: true, onClick: () => actions.onDelete!(m) }]
            : []),
        ];

  // The ⌄ and, when React is picked, the emoji picker anchored to it.
  const menu =
    menuItems.length === 0 ? null : (
      <span
        ref={setPickerAnchor}
        className={cn(
          "inline-flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100",
          // On touch, a bubble and a channel row both show it only once
          // tapped (the touch stand-in for hover; user 2026-11-19).
          "has-[[aria-expanded=true]]:opacity-100",
          tapped && "opacity-100",
          reacting && "opacity-100",
        )}
      >
        <DropdownMenu
          label="Message actions"
          trigger={<ChevronDown className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden />}
          triggerClassName="inline-flex h-[18px] w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          items={menuItems}
          // Compact (user 2026-11-04, the Pulse compact-popups board).
          compact
          menuWidth={156}
        />
        {/* A channel row draws its bar beside the ☺ instead (channelTools). */}
        {reacting === "quick" && actions.onReact && bubble && (
          <QuickReactBar
            anchor={pickerAnchor}
            worn={m.reactions.filter((r) => r.mine).map((r) => r.emoji)}
            onClose={() => setReacting(false)}
            onMore={() => setReacting("full")}
            onPick={(e, on) => {
              setReacting(false);
              actions.onReact!(m, e, on);
            }}
          />
        )}
        {reacting === "full" && actions.onReact && (
          <EmojiPicker
            anchor={pickerAnchor?.querySelector("button") ?? null}
            onClose={() => setReacting(false)}
            onPick={(e) => {
              setReacting(false);
              // Picking an emoji you already wear is a no-op, not a removal:
              // the picker ADDS; the chip is what toggles.
              actions.onReact!(m, e, true);
            }}
          />
        )}
      </span>
    );

  // WHATSAPP'S TIME LINE (user 2026-11-02, screenshot 153534): pin, saved,
  // Edited, the time and the ⌄. In a plain text bubble it floats at the end of
  // the last line, so a short message is one slim line; anything that follows
  // the text (files, reactions, a poll) puts it on its own line at the bottom.
  const timeInText =
    !!bubble && !deleted && !editing && !card && !!m.body && m.attachments.length === 0 && m.reply_count === 0;
  function metaLine(inText: boolean) {
    return (
      <span
        className={cn(
          "inline-flex h-[15px] items-center gap-1 whitespace-nowrap text-[11px] leading-[15px] text-muted-foreground",
          inText && "relative top-[5px] float-right -mb-[5px] ml-2.5",
        )}
      >
        {m.pinned && <Pin className="h-3 w-3" aria-label="Pinned" />}
        {m.saved && <BookmarkCheck className="h-3 w-3" aria-label="Saved" />}
        {m.edited_at && <EditedMark at={m.edited_at}>Edited</EditedMark>}
        <time dateTime={m.created_at}>{clockTime(m.created_at)}</time>
        {/* WhatsApp's ticks, on messages I sent: one grey = sent, two blue = everyone has read it. */}
        {bubble && mine && !deleted && (
          seen ? (
            <CheckCheck className="h-[14px] w-[14px] text-[#34a7e0]" aria-label="Seen" />
          ) : (
            <Check className="h-[14px] w-[14px]" aria-label="Sent" />
          )
        )}
        {/* THE ⌄ AFTER THE TIME (user 2026-11-04, the Pulse compact-bubbles board):
            a 20px slot that is ALWAYS there, so the ⌄ only fades in on hover and
            nothing in the bubble moves or is covered. */}
        {quickEdit && canEdit && !editing && (
          // button-shape: exempt -- a 20px glyph beside the time, the ⌄'s twin
          <button
            type="button"
            onClick={() => setEditing(true)}
            aria-label="Edit message"
            title="Edit message"
            className={cn(
              "inline-flex h-[18px] w-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-focus-within:opacity-100 group-hover:opacity-100",
              tapped && "opacity-100",
            )}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
        {menu && <span className="inline-flex w-5 shrink-0 justify-center">{menu}</span>}
      </span>
    );
  }

  // A CHANNEL ROW'S ACTIONS SIT BESIDE THE MESSAGE (user 2026-11-06, the
  // "near message" board, after WhatsApp's ☺ beside the bubble): ☺ React,
  // ↩ Reply in thread and the ⌄ trail the last word of the text instead of
  // floating at the row's far edge, 600px from a short "Vanakam". The slot is
  // always there and only fades in, so nothing in the row moves on hover; the
  // negative margin keeps the 22px chips from deepening the text's line. On a
  // touch screen the ⌄ stays visible, as before.
  const toolsInText =
    !bubble && !deleted && !editing && !m.poll && !m.event && !contact && !sticker && !!m.body;
  const channelTools =
    bubble || !menu ? null : (
      <span
        ref={setToolsEl}
        className={cn(
          "relative ml-1.5 inline-flex items-center gap-0.5 align-middle -my-[3px] whitespace-nowrap",
          // HOVER AT EVERY WIDTH (user 2026-11-17, artifact "Mobile Message
          // Actions"): a narrow window driven by a mouse hides the chips until
          // the row is hovered, exactly as the laptop does.
          // A TOUCH IS THE HOVER (user 2026-11-19): on a phone the group shows
          // only on the row that was touched (`tapped`), never at rest.
          "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100",
          (reacting || tapped) && "opacity-100",
        )}
      >
        {canAct && actions.onReact && !deleted && !editing && (
          // button-shape: exempt -- WhatsApp's round ☺ beside the message, an icon chip
          <button
            type="button"
            aria-label="React"
            title="React"
            aria-expanded={!!reacting}
            onClick={() => setReacting((r) => (r ? false : "quick"))}
            className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-surface text-[#8696a0] shadow-[0_1px_2px_rgba(11,20,26,.16)] hover:text-[#54656f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-muted-foreground"
          >
            <Smile className="h-[15px] w-[15px]" strokeWidth={1.8} aria-hidden />
          </button>
        )}
        {canAct && actions.onReply && !m.parent_id && !deleted && !editing && (
          // button-shape: exempt -- the ☺'s twin beside the message, an icon chip
          <button
            type="button"
            aria-label="Reply in thread"
            title="Reply in thread"
            onClick={() => actions.onReply!(m)}
            className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-surface text-[#8696a0] shadow-[0_1px_2px_rgba(11,20,26,.16)] hover:text-[#54656f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-muted-foreground"
          >
            <MessageSquareReply className="h-[14px] w-[14px]" strokeWidth={1.8} aria-hidden />
          </button>
        )}
        <span className="inline-flex h-[22px] w-5 items-center justify-center">{menu}</span>
        {reacting === "quick" && actions.onReact && (
          <QuickReactBar
            anchor={toolsEl}
            inline
            worn={m.reactions.filter((r) => r.mine).map((r) => r.emoji)}
            onClose={() => setReacting(false)}
            onMore={() => setReacting("full")}
            onPick={(e, on) => {
              setReacting(false);
              setTapped(false);
              actions.onReact!(m, e, on);
            }}
          />
        )}
      </span>
    );

  // The message's own pieces, drawn in both layouts below.
  const content = (
    <>
      {/* 0812: a message sent on from another chat says so, WhatsApp's way. */}
      {m.forwarded && !deleted && (
        <p className="mb-0.5 flex items-center gap-1 px-0.5 text-[11px] italic text-muted-foreground">
          <Forward className="h-3 w-3" aria-hidden /> Forwarded
        </p>
      )}
      {/* SLACK'S THREAD LINES (user 2026-11-19, artifact "Pulse Thread Replies",
          0872). In the chat, the copy of a thread reply names its thread in
          blue and a click opens it; in the thread, that reply says it was also
          sent to the chat. */}
      {threadRef && !deleted && (
        actions.onOpenThread ? (
          <button
            type="button"
            onClick={() => actions.onOpenThread!(m)}
            title="Open the thread"
            className="group/tr flex max-w-full items-baseline gap-1 text-left text-[12.5px] leading-[18px] text-muted-foreground"
          >
            <span className="shrink-0">replied to a thread:</span>
            {/* truncate-reveal: exempt -- the click opens the whole thread beside the chat */}
            <span className="min-w-0 truncate font-normal text-[var(--mention-fg,#1264a3)] group-hover/tr:underline">{threadSnippet}</span>
          </button>
        ) : (
          <p className="text-[12.5px] leading-[18px] text-muted-foreground">replied to a thread</p>
        )
      )}
      {/* 0876: the message this one quotes, WhatsApp's way — tap to go to it. */}
      {m.quote && !deleted && (
        <button
          type="button"
          onClick={() => actions.onJumpToQuote?.(m.quote!.id)}
          title="Go to the message"
          className="mb-1 mt-0.5 block w-full min-w-[8rem] rounded-md border-l-[3px] border-primary bg-primary/10 px-2 py-1 text-left hover:bg-primary/15"
        >
          <span className="block text-[12px] font-semibold leading-4 text-primary">
            {m.quote.author_id === meId ? "You" : (m.quote.author_name ?? "Former user")}
          </span>
          {/* truncate-reveal: exempt -- the tap scrolls to the whole message */}
          <span className="line-clamp-2 text-[12.5px] leading-[17px] text-muted-foreground">{quoteSnippet(m.quote, names)}</span>
        </button>
      )}
      {m.also_sent && alsoSentLabel && !deleted && (
        <p className="mb-0.5 flex items-center gap-1 px-0.5 text-[11px] text-muted-foreground">
          <Hash className="h-3 w-3 text-primary" aria-hidden /> {alsoSentLabel}
        </p>
      )}
      {deleted ? (
        <p className="text-sm italic text-muted-foreground">This message was deleted.</p>
      ) : editing && actions.onEdit ? (
        <EditBox
          message={m}
          names={names}
          members={members}
          meId={meId}
          onCancel={() => {
            setEditing(false);
            onEditDone?.();
          }}
          onSave={async (body) => {
            const ok = await actions.onEdit!(m, body);
            if (ok) {
              setEditing(false);
              onEditDone?.();
            }
            return ok;
          }}
        />
      ) : (
        <>
          {m.poll ? (
            <PollCard message={m} poll={m.poll} canAct={canAct} onReplace={actions.onReplace} names={names} meId={meId} memberIds={memberIds} />
          ) : m.event ? (
            <EventCard message={m} event={m.event} canAct={canAct} onReplace={actions.onReplace} names={names} />
          ) : contact ? (
            <ContactCard contact={contact} meId={meId} />
          ) : sticker ? null : (
            m.body &&
            (threadRef && actions.onOpenThread ? (
              // SLACK'S COPY OPENS ITS THREAD (user 2026-11-19, artifact "Pulse –
              // Open Thread like Slack": "apply"). The copy's text is the thread
              // reply itself, so a click on it opens that thread just as the
              // "replied to a thread" line above does. A click on a link, a
              // mention, a tool or a drag-selection keeps its own meaning.
              <div
                className="cursor-pointer"
                title="Open the thread"
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest("a,button,input,[role=button],[role=menu],[role=dialog]")) return;
                  if (window.getSelection()?.toString()) return;
                  actions.onOpenThread!(m);
                }}
              >
                <MessageBody body={m.body} names={names} meId={meId} trailer={timeInText ? metaLine(true) : toolsInText ? channelTools : undefined} />
              </div>
            ) : (
              <MessageBody body={m.body} names={names} meId={meId} trailer={timeInText ? metaLine(true) : toolsInText ? channelTools : undefined} />
            ))
          )}
          {/* A bubble shows Edited and Saved beside its time instead (metaLine). */}
          {!bubble && m.edited_at && (
            <EditedMark at={m.edited_at} className="text-[11px] text-muted-foreground">
              (edited)
            </EditedMark>
          )}
          {/* Your own bookmark, always visible — `saved` is read per person (0737), never anyone else's. */}
          {!bubble && m.saved && (
            <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-primary">
              <BookmarkCheck className="h-3 w-3" aria-hidden /> Saved
            </span>
          )}
        </>
      )}

      {!deleted && m.attachments.length > 0 && (
        <MessageAttachments attachments={m.attachments} onOpenFile={actions.onOpenFile} />
      )}

      {!deleted && m.reactions.length > 0 && (
        <ul
          className={cn(
            bubble ? "absolute -bottom-3.5 z-10 flex gap-0.5" : "relative mt-1 flex flex-wrap gap-1",
            bubble && (mine ? "right-1.5" : "left-1.5"),
            whoAt && "z-30",
          )}
          aria-label="Reactions"
        >
          {whoAt && (
            <ReactionsPanel
              reactions={m.reactions}
              names={names}
              meId={meId}
              anchor={whoAt}
              alignRight={!!bubble && mine}
              canAct={canAct && !!actions.onReact}
              onRemove={(emoji) => actions.onReact?.(m, emoji, false)}
              onAdd={
                actions.onReact
                  ? () => {
                      setWhoAt(null);
                      setReacting("full");
                    }
                  : null
              }
              onClose={() => setWhoAt(null)}
            />
          )}
          <li>
            <ReactionPill
              reactions={m.reactions}
              names={names}
              meId={meId}
              bubble={!!bubble}
              canAct={canAct}
              open={!!whoAt}
              onToggle={(chip) => setWhoAt((cur) => (cur ? null : chip))}
            />
          </li>
        </ul>
      )}

      {!bubble && m.reply_count > 0 && actions.onReply && (
        <button
          type="button"
          onClick={() => actions.onReply!(m)}
          className="group/tl mt-1 flex max-w-full items-center gap-1.5 text-xs font-semibold text-primary"
        >
          {/* The last replier's picture, Slack's way (artifact "Pulse Thread Replies"). */}
          {m.last_reply_author_id && (
            <span
              aria-hidden
              style={avatarStyle(replier)}
              className={cn("flex h-[18px] w-[18px] shrink-0 items-center justify-center overflow-hidden rounded-[5px] text-[9px] font-bold", AVATAR_TINT)}
            >
              {replierPhoto ? <PhotoImg src={replierPhoto} /> : initials(replier)}
            </span>
          )}
          <span className="group-hover/tl:underline">{m.reply_count === 1 ? "1 reply" : `${m.reply_count} replies`}</span>
          {m.last_reply_at && <span className="font-normal text-muted-foreground">· last {clockTime(m.last_reply_at)}</span>}
        </button>
      )}
    </>
  );

  // THE THREAD LINK SHARES THE TIME LINE in a bubble (user 2026-11-05, option B
  // of the compact-thread-reply board): "1 reply" on the left, the time on the
  // right — one line instead of two. "last 2:22 pm" moves to the tooltip.
  const bubbleReply =
    bubble && m.reply_count > 0 && actions.onReply ? (
      <button
        type="button"
        onClick={() => actions.onReply!(m)}
        title={m.last_reply_at ? `Last reply ${clockTime(m.last_reply_at)}` : undefined}
        className="whitespace-nowrap text-xs font-semibold leading-[15px] text-primary hover:underline"
      >
        {m.reply_count === 1 ? "1 reply" : `${m.reply_count} replies`}
      </button>
    ) : null;

  // BUBBLES (the Pulse redesign, 2026-10-29) for direct and group chats: yours
  // on the right in the primary colour, everyone else's on the left on white,
  // a sender's name in their own colour above a group bubble, the time inside
  // the bubble. Channels wear the group bubbles too since 2026-11-06 (user,
  // "remove this … i need this", the "bubbles instead of full-width cards"
  // artifact); the classic rows below remain for any caller passing null.
  // Same pieces, same actions, same tap rule.
  // A system line ("Roja added Yogesh") is nobody's bubble: a centred note.
  // Flat chat rows (2026-11-14) keep the same note — channels filter theirs out.
  if (m.kind === "system") {
    return (
      <div id={`msg-${m.id}`} className="flex justify-center px-3 py-1">
        <p className="max-w-[80%] rounded-[7.5px] bg-[#f8f9fa] px-3 pb-1.5 pt-[5px] text-center text-[12.5px] leading-tight text-[#54656f] shadow-[0_1px_.5px_rgba(11,20,26,.13)] dark:bg-surface dark:text-muted-foreground">{plainText(m.body, names)}</p>
      </div>
    );
  }

  if (bubble) {
    const showWho = bubble === "group" && !mine;
    return (
      <div
        ref={rowRef}
        id={`msg-${m.id}`}
        className={cn(
          // COMPACT (user 2026-11-06, the "compact messages" artifact, to
          // read like a direct chat): 6px when the sender changes (was 12),
          // 2px within one person's run, a 26px photo (was 32).
          "group relative flex scroll-mt-16 items-end gap-1.5 px-2.5",
          grouped ? "pt-0.5" : "pt-1.5",
          !deleted && m.reactions.length > 0 && "pb-3",
          mine ? "justify-end" : "justify-start",
          // A reply that also went to the chat is marked by its "# Also sent"
          // label only — no yellow band (user 2026-11-19, artifact "Pulse –
          // Thread reply without the yellow band": "apply"). The click flash
          // below still marks the reply a "replied to a thread" line opened.
          highlight && "rounded-md bg-warning-soft ring-2 ring-warning/60 transition-colors",
          swipeOn && "touch-pan-y",
        )}
      >
        {swipeOn && <SwipeIcon iconRef={swipeIconRef} />}
        {showWho && (
          <div className="w-[26px] shrink-0">
            {!grouped && (
              <span
                aria-hidden
                style={avatarStyle(author)}
                className={cn("flex h-[26px] w-[26px] items-center justify-center overflow-hidden rounded-full text-[10px] font-bold", AVATAR_TINT)}
              >
                {authorPhoto ? <PhotoImg src={authorPhoto} /> : initials(author)}
              </span>
            )}
          </div>
        )}
        <div
          className={cn(
            // WhatsApp's sizes (screenshot 153534: 14.2px text on a 19px line,
            // padding 6 / 8 / 8 / 10) in the THEME's colour (user 2026-11-02):
            // yours is --primary mixed 14% into the surface (28% for the border,
            // the text deepened from it), so it changes with the topbar colour
            // menu, light and dark; theirs white with a hairline border. 12px
            // corners with a 4px one on the sender's side.
            // COMPACT (2026-11-06): 3 / 7 / 4 / 8 padding, 10px corners, and
            // up to 78% wide so a short line keeps its time beside it.
            "relative min-w-0 max-w-[min(78%,36rem)] rounded-[10px] pb-1 pl-2 pr-[7px] pt-[3px] [&_.text-sm]:text-[14.2px] [&_.text-sm]:leading-[19px] [@media(hover:none)]:select-none",
            // A sticker is drawn without a bubble, as WhatsApp does.
            sticker
              ? "bg-transparent px-0 shadow-none [&_.text-muted-foreground]:text-muted-foreground"
              : mine
              ? // SOFT PEACH SANDAL (user 2026-11-04, the Pulse bubble-colour
                // board): a sent bubble is #FFF8F1 with a #F3E3D3 hairline in the
                // light theme, whatever the topbar colour; replies stay white.
                // Dark keeps the theme-colour mix above, since a near-white
                // bubble would glare on the dark wall.
                "border border-[#f3e3d3] bg-[#fff8f1] text-foreground shadow-[0_1px_2px_rgba(13,15,19,.06)] dark:border-[color-mix(in_srgb,var(--primary)_28%,var(--surface))] dark:bg-[color-mix(in_srgb,var(--primary)_14%,var(--surface))] dark:text-[color-mix(in_srgb,var(--primary)_35%,var(--foreground))] dark:[&_.text-foreground]:text-[color-mix(in_srgb,var(--primary)_35%,var(--foreground))] dark:[&_.text-muted-foreground]:text-[color-mix(in_srgb,var(--primary)_55%,var(--muted-foreground))]"
              : "border border-border bg-surface shadow-[0_1px_2px_rgba(13,15,19,.06)]",
            // The first bubble of a run points at its sender.
            !sticker && !grouped && (mine ? "rounded-br-[4px]" : "rounded-bl-[4px]"),
          )}
          onPointerDown={(e) => {
            if (e.pointerType !== "touch" || deleted || editing) return;
            if (!actions.onSelect && (!canAct || menuItems.length === 0)) return;
            holdFired.current = false;
            holdStart.current = { x: e.clientX, y: e.clientY };
            holdTimer.current = setTimeout(() => {
              holdFired.current = true;
              // The row goes `inert` under the finger, so its pointer-up may never come.
              holdTimer.current = null;
              if (actions.onSelect) {
                setTapped(false);
                actions.onSelect(m);
              } else setSheet(true);
            }, 400);
          }}
          onPointerUp={(e) => {
            if (holdTimer.current) clearTimeout(holdTimer.current);
            // A short tap (the hold never fired) shows the ⌄ and smiley.
            if (e.pointerType === "touch" && holdTimer.current && !holdFired.current) setTapped((v) => !v);
            holdTimer.current = null;
          }}
          onPointerCancel={() => {
            if (holdTimer.current) clearTimeout(holdTimer.current);
            holdTimer.current = null;
          }}
          onPointerMove={(e) => {
            // A scroll is not a tap or a hold; a finger's few-pixel wobble is.
            const s = holdStart.current;
            if (!holdTimer.current || !s || Math.hypot(e.clientX - s.x, e.clientY - s.y) < 8) return;
            clearTimeout(holdTimer.current);
            holdTimer.current = null;
          }}
          onContextMenu={(e) => {
            if (sheet || holdTimer.current || holdFired.current) e.preventDefault();
          }}
        >
          {showWho && !grouped && (
            <p style={avatarStyle(author)} className="text-[13px] font-bold leading-4 text-[var(--ink)]">
              {author}
            </p>
          )}
          {content}
          {!timeInText && (
            <p className={cn("mt-0.5 flex items-center gap-2.5", bubbleReply ? "justify-between" : "justify-end")}>
              {bubbleReply}
              {metaLine(false)}
            </p>
          )}
        </div>
        {canForwardPhoto && (
          // button-shape: exempt -- WhatsApp's round hover Forward beside a photo bubble (user 2026-11-05), the smiley's twin
          <button
            type="button"
            aria-label="Forward"
            title="Forward"
            onClick={() => actions.onForward!(m)}
            className={cn(
              "mb-1 flex h-7 w-7 shrink-0 items-center justify-center self-center rounded-full bg-surface/85 text-[#8696a0] shadow-[0_1px_2px_rgba(11,20,26,.12)] transition-opacity hover:text-[#54656f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-muted-foreground",
              // Next to the bubble, the smiley beyond it: bubble · ↪ · ☺ (and mirrored for mine).
              mine ? "order-[-1]" : "order-[1]",
              tapped ? "opacity-100" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
            )}
          >
            <Forward className="h-[17px] w-[17px]" strokeWidth={1.8} aria-hidden />
          </button>
        )}
        {canAct && actions.onReact && !deleted && !editing && !sticker && (
          <>
            {/* button-shape: exempt -- WhatsApp's round hover smiley beside a bubble (user 2026-11-03), an icon chip rather than an action button.
                THE CLIENT'S ICON (2026-11-04, screenshot 122815): a 32px white circle, a plain grey smiley, no border; on a phone it shows once the bubble is tapped. */}
            <button
              type="button"
              aria-label="React"
              title="React"
              onClick={() => setQuick((o) => !o)}
              aria-expanded={quick}
              className={cn(
                "mb-1 flex h-7 w-7 shrink-0 items-center justify-center self-center rounded-full bg-surface/85 text-[#8696a0] shadow-[0_1px_2px_rgba(11,20,26,.12)] transition-opacity hover:text-[#54656f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-muted-foreground",
                mine ? "order-first" : "order-last",
                quick || hoverReact || tapped ? "opacity-100" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
              )}
            >
              <Smile className="h-[19px] w-[19px]" strokeWidth={1.6} aria-hidden />
            </button>
            {quick && (
              <div
                ref={keepInside}
                role="menu"
                aria-label="Quick reactions"
                className={cn(
                  "absolute bottom-full z-30 mb-1 flex items-center gap-0.5 rounded-full border border-border bg-surface px-1.5 py-1 shadow-lg",
                  mine ? "right-3" : "left-11",
                )}
                onMouseLeave={() => !hoverReact && setQuick(false)}
              >
                {QUICK_REACTIONS.map((e) => {
                  const wearing = m.reactions.some((r) => r.emoji === e && r.mine);
                  return (
                    // button-shape: exempt -- one emoji in WhatsApp's quick-reaction bar (user 2026-11-03), a glyph in a circle
                    <button
                      key={e}
                      type="button"
                      role="menuitem"
                      aria-label={`${wearing ? "Remove" : "React with"} ${emojiName(e)}`}
                      onClick={() => {
                        setQuick(false);
                        actions.onReact!(m, e, !wearing);
                      }}
                      className={cn(
                        "flex h-9 w-9 items-center justify-center rounded-full text-[22px] transition-transform hover:-translate-y-0.5 hover:scale-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        wearing && "bg-primary-soft",
                      )}
                    >
                      {e}
                    </button>
                  );
                })}
                {/* button-shape: exempt -- the ＋ that opens the full emoji list from the quick bar */}
                <button
                  type="button"
                  aria-label="More emoji"
                  title="More emoji"
                  onClick={(ev) => {
                    const btn = ev.currentTarget;
                    setHoverReact((cur) => (cur ? null : btn));
                  }}
                  className="ml-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-surface-muted text-lg text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  +
                </button>
              </div>
            )}
            {sheet && (
              <div
                className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-2 bg-black/45 px-4"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setSheet(false);
                }}
              >
                <div role="menu" aria-label="Quick reactions" className="flex items-center rounded-full bg-surface px-1.5 py-1 shadow-xl">
                  {QUICK_REACTIONS.map((e) => {
                    const wearing = m.reactions.some((r) => r.emoji === e && r.mine);
                    return (
                      // button-shape: exempt -- one emoji in the phone's quick-reaction sheet, a glyph in a circle
                      <button
                        key={e}
                        type="button"
                        role="menuitem"
                        aria-label={`${wearing ? "Remove" : "React with"} ${emojiName(e)}`}
                        onClick={() => {
                          setSheet(false);
                          actions.onReact?.(m, e, !wearing);
                        }}
                        className={cn("flex h-8 w-8 items-center justify-center rounded-full text-xl active:scale-125", wearing && "bg-primary-soft")}
                      >
                        {e}
                      </button>
                    );
                  })}
                  {/* button-shape: exempt -- the ＋ that opens the full emoji list from the phone sheet */}
                  <button
                    type="button"
                    aria-label="More emoji"
                    onClick={(ev) => {
                      const btn = ev.currentTarget;
                      setHoverReact((cur) => (cur ? null : btn));
                    }}
                    className="ml-0.5 flex h-7 w-7 items-center justify-center rounded-full bg-surface-muted text-base text-muted-foreground"
                  >
                    +
                  </button>
                </div>
                {m.body && (
                  <p className="max-h-32 max-w-sm overflow-hidden rounded-[10px] bg-surface px-2.5 py-1.5 text-[13.5px] shadow-lg">{plainText(m.body, names)}</p>
                )}
                {/* COMPACT (user 2026-11-04): 38px rows, still a thumb's target. */}
                <ul className="w-44 overflow-hidden rounded-xl bg-surface shadow-xl">
                  {menuItems
                    .filter((it) => it.label !== "React")
                    .map((it) => {
                      const Icon = it.icon;
                      return (
                        <li key={it.label} className="border-b border-border last:border-b-0">
                          <button
                            type="button"
                            onClick={() => {
                              setSheet(false);
                              it.onClick?.();
                            }}
                            className={cn("flex h-[38px] w-full items-center gap-2.5 px-3.5 text-left text-[13.5px]", it.danger ? "text-danger" : "text-foreground")}
                          >
                            {Icon && <Icon className="h-4 w-4" aria-hidden />}
                            {it.label}
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </div>
            )}
            {hoverReact && (
              <EmojiPicker
                anchor={hoverReact}
                onClose={() => {
                  setHoverReact(null);
                  setQuick(false);
                  setSheet(false);
                }}
                onPick={(e) => {
                  setHoverReact(null);
                  setQuick(false);
                  setSheet(false);
                  actions.onReact!(m, e, true);
                }}
              />
            )}
          </>
        )}
      </div>
    );
  }

  // CHANNEL ROWS, COMPACT (user 2026-11-04, the Pulse channel-page board): a
  // 30px avatar in the person's own colour (their photo when they have one),
  // a 13px name, 13.5px text and 9px between them. On a laptop React, Reply in
  // thread and the ⌄ float as a small toolbar over the row under the mouse; on
  // a touch screen a touch on the row shows them instead (`tapped`, 2026-11-19).
  return (
    <div
      id={`msg-${m.id}`}
      ref={rowRef}
      // A CHANNEL ROW HOLDS TOO (user 2026-11-20, "Pulse – Select messages"):
      // press and hold selects it; a short touch still shows its tools.
      onPointerDown={(e) => {
        if (e.pointerType !== "touch" || deleted || editing || !actions.onSelect) return;
        holdFired.current = false;
        holdStart.current = { x: e.clientX, y: e.clientY };
        holdTimer.current = setTimeout(() => {
          holdFired.current = true;
          holdTimer.current = null;
          setTapped(false);
          actions.onSelect!(m);
        }, 400);
      }}
      onPointerMove={(e) => {
        const s = holdStart.current;
        if (!holdTimer.current || !s || Math.hypot(e.clientX - s.x, e.clientY - s.y) < 8) return;
        clearTimeout(holdTimer.current);
        holdTimer.current = null;
      }}
      onPointerCancel={() => {
        if (holdTimer.current) clearTimeout(holdTimer.current);
        holdTimer.current = null;
      }}
      onContextMenu={(e) => {
        if (holdTimer.current || holdFired.current) e.preventDefault();
      }}
      onPointerUp={(e) => {
        if (holdTimer.current) clearTimeout(holdTimer.current);
        holdTimer.current = null;
        if (e.pointerType === "touch" && !deleted && !holdFired.current) setTapped(true);
        holdFired.current = false;
      }}
      className={cn(
        // SLACK SPACING, COMPACT (user 2026-11-14, artifact "Pulse Type and
        // Spacing"): a 34px avatar, 10px to the words, 12px sides, a gap above
        // each new author. (Was 30px / 9px / 13.5px — the 2026-11-04 board.)
        "group relative flex scroll-mt-16 gap-2.5 px-3 hover:bg-surface-muted/60 focus-within:bg-surface-muted/60",
        grouped ? "py-px" : "pb-px pt-2.5",
        tapped && "bg-surface-muted/60",
        highlight && "bg-warning-soft ring-2 ring-warning/60 transition-colors",
        swipeOn && "touch-pan-y",
      )}
    >
      {swipeOn && <SwipeIcon iconRef={swipeIconRef} />}
      <div className="w-[34px] shrink-0 max-md:w-9">
        {/* A follow-on line's time in the gutter, on hover (artifact "Pulse Flat Messages"). */}
        {grouped && (
          <time
            dateTime={m.created_at}
            className="invisible block whitespace-nowrap pt-[3px] text-right text-[10px] tabular-nums text-muted-foreground group-hover:visible group-focus-within:visible"
          >
            {clockTime(m.created_at).replace(/\s?[ap]m$/i, "")}
          </time>
        )}
        {!grouped && (
          <span
            aria-hidden
            style={avatarStyle(author)}
            className={cn("mt-0.5 flex h-[34px] w-[34px] items-center justify-center overflow-hidden rounded-[7px] text-[13px] font-bold max-md:h-9 max-md:w-9 max-md:rounded-lg", AVATAR_TINT)}
          >
            {authorPhoto ? <PhotoImg src={authorPhoto} /> : initials(author)}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        {!grouped && (
          <div className="flex items-baseline gap-1.5">
            <span className="text-[15px] font-bold leading-5 text-foreground">{author}</span>
            <time dateTime={m.created_at} className="text-[11px] tabular-nums max-md:text-[12px] text-muted-foreground">
              {clockTime(m.created_at)}
            </time>
            {m.pinned && (
              <span className="flex items-center gap-0.5 text-xs text-warning">
                <Pin className="h-3 w-3" aria-hidden /> Pinned
              </span>
            )}
            {!toolsInText && channelTools}
          </div>
        )}

        {content}
      </div>

      {/* No text for the actions to trail (a photo, a poll, a card): they sit
          beside the name and time, or for a follow-on row with no header, at
          the row's top edge as before. */}
      {channelTools && !toolsInText && grouped && (
        <div className="shrink-0 self-start pt-0.5">{channelTools}</div>
      )}
      {/* A chat keeps WhatsApp's ticks on my own lines: one grey = sent, two blue = everyone has read it. */}
      {ticks && mine && !deleted && (
        <div className="shrink-0 self-end pb-[3px] text-muted-foreground">
          {seen ? (
            <CheckCheck className="h-[14px] w-[14px] text-[#34a7e0]" aria-label="Seen" />
          ) : (
            <Check className="h-[14px] w-[14px]" aria-label="Sent" />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Inline edit. The stored `<@uuid>` tokens are shown as `@Name` while editing
 * and turned back into tokens on save, so a mention survives an edit without
 * the operator ever seeing an id.
 */
function EditBox({
  message,
  names,
  members = [],
  meId,
  onSave,
  onCancel,
}: {
  message: CommMessage;
  names: Map<string, string | null>;
  members?: CommMember[];
  meId: string;
  onSave: (body: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const labels = new Map<string, string>(); // "@Name" → id
  const initial = (message.body ?? "").replace(/<@([0-9a-f-]{36})>/gi, (_, id: string) => {
    const label = `@${names.get(id.toLowerCase()) ?? "someone"}`;
    labels.set(label, id.toLowerCase());
    return label;
  });
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  // @ WHILE EDITING (user 2026-11-20, artifact "Pulse – @ while editing": "edit
  // pannumpothu @ potta channel irukka persons lam visible aaganum"). The
  // message box's own rule (composer.tsx `readMention` / `candidates`): "@"
  // at the start or after a space opens the chat's active members, never me;
  // ↑ ↓ move, Enter / Tab pick, Esc closes the list only. A pick inserts
  // "@Name " and is remembered so save turns it into a real mention token.
  // `at`: BESIDE THE "@", NOT ABOVE THE WHOLE BOX (user 2026-11-28, artifact
  // "Pulse Edit @ Placement", option A: "edit pannupothu mention ipdi mela poga
  // kudathu pakkathula than irukkanum"). Above the box, a long message pushed the
  // list under the channel header with its top rows cut off. Now it rests just
  // above the @'s line, as the message box does, and below it only when the
  // chat has no room above. null = the old spot, if it cannot be measured.
  const [mention, setMention] = useState<{ query: string; from: number; at: MentionAt | null } | null>(null);
  const [hi, setHi] = useState(0);
  const [picked, setPicked] = useState<Map<string, string>>(() => new Map());
  const hostRef = useRef<HTMLDivElement>(null);
  // Every member, scrolled (mention-list.tsx) — no longer the first six.
  const frequentMentions = useFrequentMentions(message.conversation_id);
  const candidates = !mention ? [] : mentionCandidates(members, mention.query, meId, frequentMentions);
  function readMention(el: HTMLTextAreaElement) {
    if (el.selectionStart !== el.selectionEnd) {
      setMention(null);
      return;
    }
    const before = el.value.slice(0, el.selectionStart);
    const hit = /(^|\s)@([\p{L}\p{N}._-]{0,30})$/u.exec(before);
    if (!hit) {
      setMention(null);
      setHi(0);
      return;
    }
    const from = before.length - hit[2].length - 1;
    let at: MentionAt | null = null;
    try {
      // Measured here, in the event, never in render: it reads the DOM.
      let pane: HTMLElement | null = el.parentElement;
      while (pane && !/(auto|scroll)/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
      if (hostRef.current) at = mentionAnchor(textareaCaret(el, from), hostRef.current, pane?.getBoundingClientRect().top ?? 0);
    } catch {
      at = null;
    }
    setMention({ query: hit[2], from, at });
    setHi(mentionBest(mentionCandidates(members, hit[2], meId, frequentMentions), hit[2]));
  }
  function pickMention(x: CommMember) {
    const el = boxRef.current;
    if (!mention || !el) return;
    const name = (x.full_name ?? "someone").trim();
    const caret = el.selectionStart;
    const next = `${text.slice(0, mention.from)}@${name} ${text.slice(caret)}`;
    const at = mention.from + name.length + 2;
    setText(next);
    setPicked((prev) => new Map(prev).set(`@${name}`, x.user_id.toLowerCase()));
    setMention(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at, at);
    });
  }
  // THE BOX GROWS DOWN WITH EACH LINE (user 2026-11-20: "enter key press panna
  // kela varanum"). A fixed 2-row box scrolled the new line out of sight, so
  // Enter looked like it did nothing. Measured from scrollHeight rather than
  // `field-sizing: content`, which iOS Safari does not honour.
  // IT FITS THE WHOLE TEXT (user 2026-11-20: "edit pannumpothum apdi aaganum",
  // artifact "Pulse – Edit box fits the text", option A — the message box's
  // rule). It was capped at 240px, so a long letter scrolled inside a nine-line
  // slit. Now the cap is the chat's own height less the Save row, and the chat
  // scrolls with the box so the line being typed and Save / Cancel stay in view.
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    let pane: HTMLElement | null = el.parentElement;
    while (pane && !/(auto|scroll)/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
    const room = (pane?.clientHeight ?? window.innerHeight / 2) - 72;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, Math.max(room, 120))}px`;
    rowRef.current?.scrollIntoView({ block: "nearest" });
  }, [text]);

  async function save() {
    let out = text.trim();
    const all = new Map([...labels, ...picked]);
    for (const [label, id] of [...all].sort((a, b) => b[0].length - a[0].length)) {
      out = out.split(label).join(mentionToken(id));
    }
    // A pasted or hand-typed @Name of a member is a mention too (withMemberMentions).
    out = withMemberMentions(out, members, meId);
    setBusy(true);
    await onSave(out);
    setBusy(false);
  }

  // ENTER IS A NEW LINE WHILE EDITING, on every device (user 2026-11-20: "msg
  // edit pannumbothu enter key press panna save aaga kudathu … mobile view layum
  // enter press panna keal poganum"). Plain Enter falls through to the textarea's
  // native newline — `enterAdvances` (lib/focus.ts) already stands down on a
  // <textarea>. Saving is the Save button, or Ctrl/⌘+Enter on a keyboard.
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (mention && candidates.length > 0 && !e.nativeEvent.isComposing) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setHi((h) => (h + (e.key === "ArrowDown" ? 1 : candidates.length - 1)) % candidates.length);
        return;
      }
      if ((e.key === "Enter" && !e.ctrlKey && !e.metaKey) || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        pickMention(candidates[Math.min(hi, candidates.length - 1)]);
        return;
      }
      if (e.key === "Escape") {
        // The list only; a second Esc cancels the edit.
        e.preventDefault();
        e.stopPropagation();
        setMention(null);
        return;
      }
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  }

  return (
    <div ref={hostRef} className="relative mt-1 space-y-1">
      {mention && candidates.length > 0 && (
        <MentionList
          candidates={candidates}
          oftenCount={mentionOftenCount(candidates, mention.query, frequentMentions)}
          hi={hi}
          onPick={pickMention}
          style={mention.at ?? undefined}
          className={mention.at ? "absolute z-30" : "absolute bottom-full left-0 z-30 mb-1"}
        />
      )}
      {/* caps-input: exempt -- a chat message is prose (lib/comms/types.ts) */}
      <Textarea
        ref={boxRef}
        uppercase={false}
        autoFocus
        enterKeyHint="enter"
        rows={2}
        maxLength={MESSAGE_MAX}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          readMention(e.target);
        }}
        onSelect={(e) => readMention(e.currentTarget)}
        onBlur={() => setMention(null)}
        onKeyDown={onKeyDown}
        aria-label="Edit message"
        className="resize-none overflow-y-auto text-base md:text-sm"
      />
      <div ref={rowRef} className="flex items-center gap-2">
        <Button type="button" size="sm" onClick={() => void save()} disabled={busy}>
          Save
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <span className="hidden text-[11px] text-muted-foreground md:inline">
          Enter for new line · Ctrl+Enter to save · Esc to cancel
        </span>
      </div>
    </div>
  );
}

/**
 * "(edited)" / "Edited" with the last edit's date and time on hover, focus or
 * press-and-hold (user 2026-11-16, artifact "Edited Time Tooltip"). The app's
 * one black `Tooltip`; the bubble is decorative, so the word itself carries
 * the same text as its accessible name.
 */
function EditedMark({ at, className, children }: { at: string; className?: string; children: ReactNode }) {
  const label = editedTimeLabel(at);
  if (!label) return <span className={className}>{children}</span>;
  return (
    <Tooltip label={label} touch className="inline">
      <span tabIndex={0} aria-label={`Edited ${label}`} className={cn("cursor-default rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}>
        {children}
      </span>
    </Tooltip>
  );
}

/**
 * WhatsApp's reaction bar for the ⌄ menu's React and a channel row's ☺ (user
 * 2026-11-17, artifact "Pulse Quick Reactions"): the six everyday emoji and ＋.
 * A worn emoji is lit and a second tap takes it off; ＋ hands over to the full
 * `EmojiPicker`. ← → walk it, Escape or a click outside closes it.
 *
 * WHERE (user 2026-11-17, artifact "Pulse Reaction Bar Place"): it never
 * covers a name or a message's words. In a channel row (`inline`) it opens on
 * the ☺'s own line, in the empty space after the text; when that line is too
 * full it drops just under it, in the reaction-chip gap. On a bubble it keeps
 * the picker's place, above the bubble unless that is the top of the pane.
 */
function QuickReactBar({
  anchor,
  inline = false,
  worn,
  onPick,
  onMore,
  onClose,
}: {
  anchor: HTMLElement | null;
  /** A channel row: `anchor` is the ☺ · ↩ · ⌄ group, and the bar sits beside it. */
  inline?: boolean;
  worn: string[];
  onPick: (emoji: string, on: boolean) => void;
  onMore: () => void;
  onClose: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [down] = useState(() => !!anchor && anchor.getBoundingClientRect().top < 120);
  // Inline: beside when the bar fits between the group and the row's edge;
  // otherwise under the line, running left or right into whichever side has
  // room. BAR_W is the bar's drawn width (6 × 36 + the ＋ + padding).
  const [at] = useState<"beside" | "under-left" | "under-right">(() => {
    if (!inline || !anchor) return "beside";
    const BAR_W = 270;
    const a = anchor.getBoundingClientRect();
    const row = (anchor.closest("[id^='msg-']") ?? document.body).getBoundingClientRect();
    if (row.right - a.right - 8 >= BAR_W) return "beside";
    return a.right - row.left >= BAR_W ? "under-right" : "under-left";
  });
  useEffect(() => {
    boxRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    // The ☺ / ⌄ beside the message toggles the bar itself, so a press there
    // is not "outside". In a channel row the ☺ sits two spans up from the ⌄'s.
    const home = inline ? anchor : (anchor?.parentElement?.parentElement ?? anchor);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (boxRef.current?.contains(t) || home?.contains(t)) return;
      onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [anchor, inline, onClose]);

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      anchor?.querySelector("button")?.focus();
      return;
    }
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const list = Array.from(boxRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    list[(at + step + list.length) % list.length]?.focus();
  }

  return (
    <div
      ref={(el) => {
        boxRef.current = el;
        keepInside(el);
      }}
      role="menu"
      aria-label="Quick reactions"
      onKeyDown={onKey}
      className={cn(
        "absolute z-30 flex items-center gap-0.5 rounded-full border border-border bg-surface px-1.5 py-1 shadow-lg",
        !inline
          ? cn("right-0", down ? "top-full mt-1" : "bottom-full mb-1")
          : at === "beside"
            ? "left-full top-1/2 ml-1.5 -translate-y-1/2"
            : cn("top-full mt-1", at === "under-right" ? "right-0" : "left-0"),
      )}
    >
      {QUICK_REACTIONS.map((e) => {
        const wearing = worn.includes(e);
        return (
          // button-shape: exempt -- one emoji in WhatsApp's quick-reaction bar, a glyph in a circle
          <button
            key={e}
            type="button"
            role="menuitem"
            aria-label={`${wearing ? "Remove" : "React with"} ${emojiName(e)}`}
            title={emojiName(e)}
            onClick={() => onPick(e, !wearing)}
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-full text-[22px] transition-transform hover:-translate-y-0.5 hover:scale-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:transform-none",
              wearing && "bg-primary-soft",
            )}
          >
            {e}
          </button>
        );
      })}
      {/* button-shape: exempt -- the ＋ that opens the full emoji list from the quick bar */}
      <button
        type="button"
        role="menuitem"
        aria-label="More emoji"
        title="More emoji"
        onClick={onMore}
        className="ml-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-surface-muted text-lg text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        +
      </button>
    </div>
  );
}

/** 0876: the ↩ that slides in from the left while a message is swiped. Hidden at rest. */
function SwipeIcon({ iconRef }: { iconRef: RefObject<HTMLSpanElement | null> }) {
  return (
    <span
      ref={iconRef}
      aria-hidden
      style={{ opacity: 0, transform: "scale(.6)" }}
      className="pointer-events-none absolute -left-9 top-1/2 -mt-3.5 flex h-7 w-7 items-center justify-center rounded-full border border-border bg-surface text-muted-foreground shadow-sm"
    >
      <Reply className="h-3.5 w-3.5" />
    </span>
  );
}

/** 0876: one or two lines of what a quote shows. */
function quoteSnippet(q: NonNullable<CommMessage["quote"]>, names: Map<string, string | null>): string {
  if (q.deleted) return "This message was deleted";
  const kind = cardKind(q.body);
  if (kind === "poll") return "📊 Poll";
  if (kind === "event") return "📅 Event";
  if (kind === "contact") return "👤 Contact";
  if (kind === "sticker") return "Sticker";
  const text = plainText(q.body, names).replace(/\s+/g, " ").trim();
  if (text) return text.slice(0, 160);
  return q.file_name ? `📎 ${q.file_name}` : "Message";
}

/**
 * ALL OF A MESSAGE'S REACTIONS IN ONE PILL (user 2026-11-23, artifact "Pulse:
 * Grouped Message Reactions", option A): up to three emoji, most used first,
 * then the total. A click shows who reacted, and every emoji past the third is
 * in that panel; your own is removed from there (artifact "Pulse – Who reacted").
 */
function ReactionPill({
  reactions,
  names,
  meId,
  bubble,
  canAct,
  open,
  onToggle,
}: {
  reactions: CommMessage["reactions"];
  names: Map<string, string | null>;
  meId: string;
  bubble: boolean;
  canAct: boolean;
  open: boolean;
  onToggle: (chip: HTMLButtonElement) => void;
}) {
  // A stable sort, so a tie keeps the order the emoji were first used in.
  const ranked = [...reactions].sort((a, b) => b.count - a.count);
  const total = reactions.reduce((n, r) => n + r.count, 0);
  const mine = reactions.some((r) => r.mine);
  const said = ranked.map((r) => `${emojiName(r.emoji)}: ${reactorNames(r.users, names, meId)}`).join("; ");
  return (
    // button-shape: exempt -- a reaction chip: a pill that opens "who reacted", not a worded button; there is no group of choices for ToggleGroup to hold
    <button
      type="button"
      onClick={(e) => onToggle(e.currentTarget)}
      aria-haspopup="dialog"
      aria-expanded={open}
      title={said}
      aria-label={`${total} ${total === 1 ? "reaction" : "reactions"}. ${said}. Press to see who reacted`}
      className={cn(
        "flex items-center gap-1 rounded-full border text-xs",
        // A bubble's chip: 22px, one line, a soft shadow and no thick ring
        // (user 2026-11-04, the Pulse compact-bubbles board).
        bubble ? "h-[22px] gap-0.5 whitespace-nowrap px-[5px] text-[13px] leading-none shadow-[0_1px_2px_rgba(11,20,26,.18)]" : "px-2 py-0.5",
        mine ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-foreground",
        bubble && !mine && "border-transparent",
        canAct && "hover:border-primary",
      )}
    >
      <span aria-hidden className="whitespace-nowrap">
        {ranked.slice(0, 3).map((r) => r.emoji).join("")}
      </span>
      {(!bubble || total > 1) && (
        <span className={cn("tabular-nums", bubble ? "text-[11px] text-muted-foreground" : "text-xs")} aria-hidden>
          {total}
        </span>
      )}
    </button>
  );
}
