"use client";

import { MentionList, mentionAnchor, mentionBest, mentionCandidates, mentionOftenCount, useFrequentMentions, type MentionAt } from "./mention-list";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type FormEvent, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import {
  AtSign,
  Bold,
  Code,
  Italic,
  Link,
  List,
  ListOrdered,
  Loader2,
  Mic,
  Paperclip,
  Send,
  Smile,
  SquareCode,
  Strikethrough,
  TextQuote,
  Underline,
  Video,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { docToMessage, textToDoc } from "@/lib/comms/rich-text";
import { draftScope, readDraft, writeDraft } from "@/lib/comms/drafts";
import { createClient } from "@/lib/supabase/client";
import { useUnsavedGuard } from "@/lib/reload-guard";
import {
  ATTACHMENTS_PER_MESSAGE,
  MESSAGE_MAX,
  attachmentPath,
  attachmentProblem,
  mentionToken,
  recordToken,
  RECORD_KINDS,
  withMemberMentions,
  type AttachmentInput,
  type CommMember,
  type RecordPreview,
} from "@/lib/comms/types";
import { cn } from "@/lib/utils";
import { discardUpload, verifyUpload } from "@/lib/comms/attachment-actions";
import { ACCEPT_ATTR, ATTACHMENT_TYPES_LABEL } from "@/lib/comms/attachments";
import { fileId, fileKey } from "@/lib/comms/file-id";
import { fileInChat, uploadWithProgress, type UploadSession } from "@/lib/comms/upload";
import { shrinkImage } from "@/lib/files/shrink-image";
import { ComposerEmojiPanel } from "./emoji-picker";
import { fileSize } from "./message-body";
import { RecordPickerSheet } from "./record-picker-sheet";
import { AttachMenu, type AttachItem } from "./attach-menu";
import { ClipRecorder, type ClipKind } from "./clip-recorder";
import { CameraScreen, type CameraMode } from "./camera-screen";
import { ContactSheet, EventSheet, PollSheet } from "./attach-sheets";
import { STICKER_TOKEN, contactBody } from "@/lib/comms/cards";
import { blockText, MentionHighlight, mentionHighlightKey, mentionSource, mentionSpans, setMentionSource } from "./mention-highlight";

type FormatKey = "b" | "i" | "u" | "s" | "link" | "ol" | "ul" | "quote" | "code" | "codeblock";

/*
 * Aa IN THE CHAT BOX (user 2026-11-14, artifact "Pulse Type and Spacing",
 * Message box ▸ Aa): the formatting bar comes back above the pill, opened and
 * shut by an Aa button inside it. The choice is this browser's own convenience
 * (one key, every chat), so it lives in localStorage — read through
 * useSyncExternalStore so the server render and the first paint agree (shut).
 */
const AA_KEY = "pulse:aa";
const aaListeners = new Set<() => void>();
function readAa(): boolean {
  try {
    return localStorage.getItem(AA_KEY) === "1";
  } catch {
    return false;
  }
}
function writeAa(on: boolean) {
  try {
    localStorage.setItem(AA_KEY, on ? "1" : "0");
  } catch {
    /* private window: the bar still toggles for this page */
  }
  aaListeners.forEach((l) => l());
}
function subscribeAa(l: () => void) {
  aaListeners.add(l);
  return () => {
    aaListeners.delete(l);
  };
}
/** Which editor state lights each button (aria-pressed). */
const ACTIVE: Record<FormatKey, string> = {
  b: "bold",
  i: "italic",
  u: "underline",
  s: "strike",
  link: "link",
  ol: "orderedList",
  ul: "bulletList",
  quote: "blockquote",
  code: "code",
  codeblock: "codeBlock",
};

/** Pasted HTML with every link whose words start with "@" replaced by those words. */
function unwrapAtLinks(html: string): string {
  if (!/<a/i.test(html) || typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  let changed = false;
  for (const a of Array.from(doc.querySelectorAll("a"))) {
    const words = (a.textContent ?? "").trim();
    if (!/^@\S/.test(words)) continue;
    a.replaceWith(doc.createTextNode(words));
    changed = true;
  }
  return changed ? doc.body.innerHTML : html;
}

/** The text of the caret's own line, up to the caret (mentions read it). */
function textBeforeCaret(ed: Editor): string {
  const { $from } = ed.state.selection;
  return $from.parent.textBetween(0, $from.parentOffset, undefined, "￼");
}

/** The formatting bar, left to right; `sep` draws a divider before the button. */
const FORMAT: { key: FormatKey; label: string; icon: LucideIcon; keys?: string; sep?: boolean }[] = [
  { key: "b", label: "Bold", icon: Bold, keys: "Ctrl+B" },
  { key: "i", label: "Italic", icon: Italic, keys: "Ctrl+I" },
  { key: "u", label: "Underline", icon: Underline, keys: "Ctrl+U" },
  { key: "s", label: "Strikethrough", icon: Strikethrough },
  { key: "link", label: "Link", icon: Link, sep: true },
  { key: "ol", label: "Numbered list", icon: ListOrdered, sep: true },
  { key: "ul", label: "Bulleted list", icon: List },
  { key: "quote", label: "Quote", icon: TextQuote, sep: true },
  { key: "code", label: "Code", icon: Code },
  { key: "codeblock", label: "Code block", icon: SquareCode },
];

/**
 * One pending file: uploading (with progress) -> checking (the server reads its
 * first bytes, 0761) -> done, or failed with the reason. Only `done` files are
 * sent; a removed chip deletes its upload.
 */
type Upload = {
  key: string;
  name: string;
  size: number;
  /** held: the same file is already in this chat; it waits for "Send anyway". */
  status: "uploading" | "checking" | "done" | "failed" | "held";
  progress: number;
  path?: string;
  file?: AttachmentInput;
  error?: string;
  /** Failed on the connection: it can carry on. */
  retry?: boolean;
  /**
   * A PICTURE SHOWS AS ITSELF (user 2026-12-02, artifact "Pulse Image Preview" —
   * https://claude.ai/artifact/KzEYh7MnWgykNX9TLZPwKD). An image waiting in the box
   * was a file name ("Screenshot 2026-12-02 0925 36.jpg"), so two screenshots looked
   * the same and the wrong one went. This is a local `blob:` URL of the file being
   * sent — shown at once, before the upload ends — and revoked when it leaves the box.
   */
  preview?: string;
};

/** What an upload needs to carry on after it stopped. Kept beside the chips, not in them. */
type UploadJob = {
  id: string | null;
  file: File;
  path: string;
  session: UploadSession;
  uploaded: boolean;
  state: "held" | "going" | "stopped" | "done";
};

/**
 * The message box.
 *
 * ## ENTER IS A NEW LINE; ONLY THE SEND BUTTON SENDS (user 2026-11-13)
 *
 * This reverses the Phase-3 "Enter sends, Shift+Enter new line" default at the
 * client's request: a message goes only when Send is clicked or tapped, so a
 * stray Enter can never post a half-written message. The hub root carries
 * `data-focus-scope="off"`, so the app-wide Enter-advance stays out of the box.
 *
 * ## ON A PHONE, RETURN IS A NEW LINE (user 2026-10-31, "keyboard … optimized
 * for mobile")
 *
 * An on-screen keyboard has no Shift, so "Shift+Enter for a new line" cannot be
 * typed there: return makes the new line and the round Send button sends, as in
 * every phone chat app (`useTouchPhone` — a coarse pointer under 768px; a tablet
 * or a laptop with a keyboard keeps Enter-sends). On a phone the box also does
 * not grab focus when a conversation opens — the keyboard would cover the
 * messages the person came to read — and Send, the formatting buttons and the
 * quick replies never take focus from the box, so the keyboard stays up between
 * messages instead of dropping and springing back.
 *
 * ## caps-input: exempt -- a chat message is prose, not a stored value
 * (reasoning in lib/comms/types.ts; same carve-out as the order channel).
 *
 * ## MENTIONS
 *
 * Typing `@` offers the conversation's active members. Picking one inserts
 * `@Name` for the eye and remembers name → id; on send each remembered `@Name`
 * becomes the `<@uuid>` token the server parses. The SERVER decides who was
 * really mentioned (active members only) — this list is a convenience.
 *
 * ## RECORD LINKS (phase 6)
 *
 * "Link a record" picks a PO, indent or RE the SENDER may see and inserts
 * `[PO PO-0012]` for the eye; on send it becomes `<rec:kind:uuid>`. Only the
 * kind and id travel — each reader's chip is resolved for that reader.
 *
 * ## THE FORMATTING BAR (user 2026-10-29, the Slack-style box)
 *
 * Bold · Italic · Underline · Strike · Link · numbered and bulleted lists ·
 * quote · code · code block, over the box; Aa below hides or shows it.
 *
 * LIVE SINCE 2026-11-16 (user, artifact "Pulse Live Formatting", option A):
 * the box is a Tiptap editor, so Bold makes the text bold AS IT IS TYPED and
 * the button stays lit while it is on — it used to wrap the selection in `**`
 * and show the stars until the message was sent. What is SENT is unchanged:
 * `docToMessage` (lib/comms/rich-text.ts) writes the same plain-text markers
 * lib/comms/format.ts reads, so old messages and every reader are untouched.
 * Ctrl+B / Ctrl+I / Ctrl+U work in the box. The emoji button inserts at the
 * caret; the @ button types an @ and opens the same member list typing one does.
 *
 * ## FILES UPLOAD WHEN CHOSEN
 *
 * Straight from the browser into the private bucket (its insert policy
 * requires membership of the folder's conversation), so Send carries only the
 * keys. Type and size are checked here for the sentence, and again by the
 * bucket and the send RPC for the guarantee.
 */
export function Composer({
  conversationId,
  members,
  meId,
  placeholder,
  onSend,
  autoFocus = false,
  chat = false,
  chatPlaceholder = "Type a message",
  onEditLast,
  onPosted,
  fill,
  footer,
  header,
  focusKey = 0,
  draftParent = null,
  stackTools = false,
}: {
  conversationId: string;
  members: CommMember[];
  meId: string;
  placeholder: string;
  /** Resolve true when the message is accepted (or queued) and the box may clear. */
  onSend: (body: string | null, attachments: AttachmentInput[]) => Promise<boolean>;
  /** 0776: a poll or an event went straight to the server — read the newest messages. */
  onPosted?: () => void;
  /** A smart-reply chip: put this text in the box (never sends). `n` makes a repeat pick count. */
  fill?: { text: string; n: number } | null;
  autoFocus?: boolean;
  /** Pulse's direct and group chats (the colourful redesign, 2026-10-29):
   *  a rounded, tinted box and a round coral Send. A channel keeps the plain box. */
  chat?: boolean;
  /** The pill's own short hint in `chat` mode ("Reply" in a thread). */
  chatPlaceholder?: string;
  /** ↑ in an EMPTY box: edit your last message. True when there was one to
   *  edit (the key is then taken); false lets ↑ do what it always did. */
  onEditLast?: () => boolean;
  /** A row that belongs to the message being written — the thread's "Also
   *  send to # channel" (Slack). Drawn inside the plain box under its action
   *  row; in `chat` mode, directly under the pill, lined up with its text. */
  footer?: ReactNode;
  /** A thread's reply box: the parent message, so its draft is kept apart from the chat's. */
  draftParent?: string | null;
  /** 0876: drawn above the box — the message being quoted ("swipe to reply"). */
  header?: ReactNode;
  /** 0876: bump to put the caret in the box (a swipe chose a message to quote). */
  focusKey?: number;
  /** A narrow pane's box (the thread panel): once the text runs past one line,
   *  the icons drop to a strip under it and the words take the full width. */
  stackTools?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const fileRef = useRef<HTMLInputElement>(null);
  // The 📎 menu's pickers (attach-menu.tsx): each opens the chooser for its kind.
  const mediaRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLInputElement>(null);
  const stickerRef = useRef<HTMLInputElement>(null);
  const [card, setCard] = useState<null | "contact" | "poll" | "event">(null);
  const [stickering, setStickering] = useState(false);
  // The message as it will be sent (markers, not HTML), kept in step with the editor.
  const [text, setText] = useState("");
  const [filledN, setFilledN] = useState(0);
  if (fill && fill.n !== filledN) {
    setFilledN(fill.n);
    setText(fill.text);
  }
  const [uploads, setUploads] = useState<Upload[]>([]);
  const jobs = useRef(new Map<string, UploadJob>());
  /** Every preview URL still alive, so leaving the chat frees them (`Upload.preview`). */
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const live = previews.current;
    return () => {
      for (const url of live) URL.revokeObjectURL(url);
      live.clear();
    };
  }, []);
  const dropPreview = (url?: string) => {
    if (!url) return;
    URL.revokeObjectURL(url);
    previews.current.delete(url);
  };
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // What the operator sees → the token sent: "@Name" → <@uuid>, "[PO PO-0012]" → <rec:…>.
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [linking, setLinking] = useState(false);
  // `from` is the document position of the "@" being typed; `at` is where the
  // list hangs, just above it (null = the box's top-left, if it cannot be measured).
  const [mention, setMention] = useState<{ query: string; from: number; at: MentionAt | null } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [hi, setHi] = useState(0);
  // The Link button's address box: the URL being typed, or null while shut.
  const [linkAsk, setLinkAsk] = useState<string | null>(null);

  // ProseMirror keeps the handlers it was created with, so it reads the
  // latest key handler through a ref (assigned in an effect further down).
  const keyRef = useRef<(e: globalThis.KeyboardEvent) => boolean>(() => false);
  // Same for paste: it calls `addFiles`, which reads the current uploads.
  const pasteRef = useRef<(e: ClipboardEvent) => boolean>(() => false);
  const runRef = useRef<(key: string) => Promise<void>>(async () => {});
  const editor = useEditor(
    {
      immediatelyRender: false,
      shouldRerenderOnTransaction: false,
      // Not on a phone: the keyboard would cover the messages the person came to read.
      autofocus:
        autoFocus && typeof window !== "undefined" && !window.matchMedia("(pointer: coarse) and (max-width: 767px)").matches
          ? "end"
          : false,
      extensions: [
        StarterKit.configure({
          heading: false,
          horizontalRule: false,
          trailingNode: false,
          dropcursor: false,
          link: { openOnClick: false, autolink: true, defaultProtocol: "https", protocols: ["http", "https"] },
        }),
        Placeholder.configure({ placeholder: chat ? chatPlaceholder : placeholder }),
        // Blue @mentions while typing (mention-highlight.ts).
        MentionHighlight,
      ],
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": placeholder,
          spellcheck: "true",
          autocapitalize: "sentences",
          autocorrect: "on",
          // The phone keyboard's return key says what it does here.
          enterkeyhint: "enter",
          class: cn(
            "min-h-full whitespace-pre-wrap break-words outline-none",
            "[&_p]:m-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5",
            "[&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-2 [&_blockquote]:text-muted-foreground",
            "[&_code]:rounded [&_code]:bg-surface-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em]",
            "[&_pre]:rounded-md [&_pre]:bg-surface-muted [&_pre]:p-2 [&_pre]:font-mono [&_pre]:text-xs [&_pre_code]:bg-transparent [&_pre_code]:p-0",
            "[&_a]:text-primary [&_a]:underline",
            // The hint ("Type a message"). Laid OVER the empty line, one line with "…" on a
            // narrow phone. Never a zero-height float with overflow-hidden: that clips the
            // text to nothing, which is how the hint vanished on 2026-11-20.
            "[&_.is-editor-empty:first-child]:relative [&_.is-editor-empty:first-child]:before:pointer-events-none [&_.is-editor-empty:first-child]:before:absolute [&_.is-editor-empty:first-child]:before:inset-x-0 [&_.is-editor-empty:first-child]:before:top-0 [&_.is-editor-empty:first-child]:before:truncate [&_.is-editor-empty:first-child]:before:text-muted-foreground [&_.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
          ),
        },
        handleKeyDown: (_view, e) => keyRef.current(e),
        handlePaste: (_view, e) => pasteRef.current(e),
        // A MENTION COPIED OUT OF SLACK (user 2026-11-28, artifact "Pulse Mixed
        // Mentions"): Slack puts "@NOOR" on the clipboard as a link to their
        // Slack profile. Pasted as a link it was a dark underlined word that
        // alerted nobody; unwrapped to plain "@NOOR", the send turns it into a
        // real mention when the name is a member here (withMemberMentions).
        transformPastedHTML: (html) => unwrapAtLinks(html),
      },
      onUpdate: ({ editor: ed }) => {
        setText(docToMessage(ed.getJSON()));
        readMention(ed);
      },
      onSelectionUpdate: ({ editor: ed }) => readMention(ed),
      onBlur: () => setMention(null),
    },
    // Once per box: it is keyed by conversation.
    [],
  );
  // The members or the picks changed: hand them to the highlighter and have it
  // repaint (a meta-only transaction — the document and the caret do not move).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    setMentionSource(editor, { members, meId, labels: [...picked.keys()] });
    try {
      editor.view.dispatch(editor.state.tr.setMeta(mentionHighlightKey, true));
    } catch {
      /* the editor's view is not mounted yet: its first draw reads the ref */
    }
  }, [editor, members, meId, picked]);
  // 0876: a swipe-to-reply puts the caret in the box, as WhatsApp does.
  useEffect(() => {
    if (focusKey > 0) editor?.commands.focus("end");
  }, [focusKey, editor]);
  // Lights the bar's buttons for what is on at the caret (Bold stays lit while typing bold).
  const active = useEditorState({
    editor,
    selector: ({ editor: ed }) =>
      ed ? Object.fromEntries(FORMAT.map((f) => [f.key, ed.isActive(ACTIVE[f.key])])) as Record<FormatKey, boolean> : null,
  });
  // A smart-reply chip: the text goes into the box as typed (never sends).
  useEffect(() => {
    if (!fill || !editor) return;
    editor.commands.setContent(textToDoc(fill.text), { emitUpdate: false });
    editor.commands.focus("end");
  }, [fill, editor]);

  // DRAFTS (user 2026-11-21, artifact "Pulse – Message drafts", option C;
  // lib/comms/drafts.ts). The box opens with what was left in it — after
  // another app, a closed browser or the phone going off — and every change
  // is kept on the device at once and on the server a moment later. Nothing is
  // written until the restore has run, so the empty first render can never
  // overwrite the draft it is about to show.
  const scope = draftScope(conversationId, draftParent);
  const restored = useRef(false);
  useEffect(() => {
    if (!editor) return;
    const put = () => {
      const d = readDraft(meId, scope);
      if (!d || !editor.isEmpty) return;
      // emitUpdate: onUpdate sets `text` from the restored document.
      editor.commands.setContent(textToDoc(d.t), { emitUpdate: true });
      setPicked(new Map(d.p));
    };
    put();
    restored.current = true;
    // A newer draft typed on another device arrives after the server pull.
    window.addEventListener("pulse-drafts-pulled", put);
    return () => window.removeEventListener("pulse-drafts-pulled", put);
  }, [editor, meId, scope]);
  useEffect(() => {
    if (!restored.current) return;
    writeDraft(meId, scope, text, [...picked]);
  }, [meId, scope, text, picked]);

  const [dragging, setDragging] = useState(false);
  // The formatting bar: "auto" = shown on a desktop, folded on a phone, where
  // its ten buttons would wrap to two rows over the message (2026-10-29). Aa
  // then turns it on or off explicitly on either.
  const [format, setFormat] = useState<"auto" | "on" | "off">("auto");
  const aaOn = useSyncExternalStore(subscribeAa, readAa, () => false);
  // The emoji button that opened the picker, or null while it is shut.
  const [emojiAt, setEmojiAt] = useState<HTMLButtonElement | null>(null);
  // 📹 / 🎤 — the clip being recorded (artifact "Pulse Audio Video Clips",
  // 2026-11-20); the recording bar stands in the pill's place while it is set.
  const [clipKind, setClipKind] = useState<ClipKind | null>(null);
  // 📹 and 📎 ▸ Camera open the full-screen camera (2026-11-24, artifact
  // "Chat camera — full screen"); only 🎤 still uses the bar above.
  const [camera, setCamera] = useState<CameraMode | null>(null);
  const uploading = uploads.some((u) => u.status === "uploading" || u.status === "checking");
  // Typed text no longer holds off the silent update: it is kept as a draft
  // (below) and comes back after the reload. Files and a send in flight are not.
  useUnsavedGuard(uploads.length > 0 || busy);

  const frequentMentions = useFrequentMentions(conversationId);
  const candidates = useMemo(() => {
    if (!mention) return [];
    // Every member, scrolled (mention-list.tsx) — no longer the first six.
    return mentionCandidates(members, mention.query, meId, frequentMentions);
  }, [mention, members, meId, frequentMentions]);

  /** Opens the member list while the caret sits just after "@name" on its line. */
  function readMention(ed: Editor) {
    if (!ed.state.selection.empty) {
      setMention(null);
      return;
    }
    const m = /(^|\s)@([\p{L}\p{N}._-]{0,30})$/u.exec(textBeforeCaret(ed));
    if (!m) {
      setMention(null);
      setHi(0);
      return;
    }
    const from = ed.state.selection.from - m[2].length - 1;
    let at: MentionAt | null = null;
    try {
      // Measured here, in the editor's event, never in render: it reads the DOM.
      if (rootRef.current) at = mentionAnchor(ed.view.coordsAtPos(from), rootRef.current);
    } catch {
      at = null; // A position the view cannot draw yet: the list keeps its old corner.
    }
    setMention({ query: m[2], from, at });
    setHi(mentionBest(mentionCandidates(members, m[2], meId, frequentMentions), m[2]));
  }

  function pickMention(m: CommMember) {
    if (!mention || !editor) return;
    const name = (m.full_name ?? "someone").trim();
    editor
      .chain()
      .focus()
      .insertContentAt({ from: mention.from, to: editor.state.selection.from }, { type: "text", text: `@${name} ` })
      .run();
    setPicked((prev) => new Map(prev).set(`@${name}`, mentionToken(m.user_id)));
    setMention(null);
  }

  function withTokens(value: string): string {
    // Longest label first, so "@ANBU SELVAN" is not eaten by "@ANBU".
    let out = value;
    for (const [label, token] of [...picked].sort((a, b) => b[0].length - a[0].length)) {
      out = out.split(label).join(token);
    }
    // A pasted or hand-typed @Name of a member is a mention too (withMemberMentions).
    return withMemberMentions(out, members, meId);
  }

  /** Text at the caret, as typed (no formatting read from it). */
  function insertAtCaret(piece: string): void {
    editor?.chain().focus().insertContent({ type: "text", text: piece }).run();
  }

  function insertRecord(p: RecordPreview) {
    const label = `[${RECORD_KINDS[p.kind].short} ${p.number}]`;
    const before = editor ? textBeforeCaret(editor) : "";
    const pad = before && !/\s$/.test(before) ? " " : "";
    insertAtCaret(`${pad}${label} `);
    setPicked((prev) => new Map(prev).set(label, recordToken(p.kind, p.id)));
    setLinking(false);
  }

  function startMention() {
    const before = editor ? textBeforeCaret(editor) : "";
    // Inserting fires onUpdate, which opens the member list.
    insertAtCaret(before && !/\s$/.test(before) ? " @" : "@");
  }

  /** The Link button: take a link off, or ask for the address. */
  function link() {
    if (!editor) return;
    if (editor.isActive("link")) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    setLinkAsk("https://");
  }

  function applyLink(e: FormEvent) {
    e.preventDefault();
    if (!editor || linkAsk === null) return;
    let url: URL | null = null;
    try {
      url = new URL(linkAsk.trim());
    } catch {
      url = null;
    }
    // Only http(s): the reader refuses any other link (lib/comms/format.ts).
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
      setProblem("Type a web address starting with http:// or https://");
      return;
    }
    const href = url.href;
    setProblem(null);
    setLinkAsk(null);
    if (editor.state.selection.empty) {
      editor.chain().focus().insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
  }

  function runFormat(key: FormatKey) {
    if (!editor) return;
    const c = editor.chain().focus();
    if (key === "b") c.toggleBold().run();
    else if (key === "i") c.toggleItalic().run();
    else if (key === "u") c.toggleUnderline().run();
    else if (key === "s") c.toggleStrike().run();
    else if (key === "code") c.toggleCode().run();
    else if (key === "ol") c.toggleOrderedList().run();
    else if (key === "ul") c.toggleBulletList().run();
    else if (key === "quote") c.toggleBlockquote().run();
    else if (key === "codeblock") c.toggleCodeBlock().run();
    else link();
  }

  const patchUpload = (key: string, next: Partial<Upload>) =>
    setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...next } : x)));

  /** `original`: 📎 ▸ Document — the operator chose the file itself, so it is
   *  sent as it is. Every other way in (gallery, drop, paste) shrinks a photo
   *  first (lib/files/shrink-image.ts). */
  async function addFiles(files: FileList | File[] | null, { original = false }: { original?: boolean } = {}) {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    if (uploads.length + list.length > ATTACHMENTS_PER_MESSAGE) {
      setProblem(`Attach at most ${ATTACHMENTS_PER_MESSAGE} files to one message.`);
      return;
    }
    setProblem(null);
    // Cleared now, so picking the same file again is noticed while it uploads.
    if (fileRef.current) fileRef.current.value = "";
    // Files upload side by side; each chip follows its own progress.
    await Promise.all(
      list.map(async (picked) => {
        // The id is the picked file's own: shrinking a photo may not give the same bytes twice.
        const [id, file] = await Promise.all([fileId(picked), original ? picked : shrinkImage(picked)]);
        const bad = attachmentProblem(file);
        if (bad) {
          setProblem(`${file.name}: ${bad}`);
          return;
        }
        // ONE FILE, ONE UPLOAD (user 2026-12-03, artifact "Pulse file upload — now vs new").
        const twin = id ? Array.from(jobs.current).find(([, j]) => j.id === id) : undefined;
        if (twin) {
          setProblem(`${picked.name} is already picked.`);
          if (twin[1].state === "stopped") void runUpload(twin[0]);
          return;
        }
        const key = crypto.randomUUID();
        const path = attachmentPath(conversationId, file.name, fileKey(id));
        jobs.current.set(key, { id, file, path, session: {}, uploaded: false, state: "held" });
        const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
        if (preview) previews.current.add(preview);
        setUploads((u) => [...u, { key, name: file.name, size: file.size, status: "uploading", progress: 0, path, preview }]);
        if (id && (await fileInChat(supabase, conversationId, id).catch(() => false))) {
          patchUpload(key, { status: "held" });
          return;
        }
        await runUpload(key);
      }),
    );
  }

  /** Upload, or carry on with, one picked file: Resume, Send anyway and the internet coming back all end here. */
  async function runUpload(key: string) {
    const job = jobs.current.get(key);
    if (!job || job.state === "going" || job.state === "done") return;
    const { file, path } = job;
    job.state = "going";
    patchUpload(key, { status: "uploading", error: undefined, retry: false });
    const stop = (error: string, retry: boolean, saved = 0) => {
      if (retry) job.state = "stopped";
      else jobs.current.delete(key); // Picked again, it starts as a new file.
      patchUpload(key, { status: "failed", error, retry, progress: saved });
    };
    if (!job.uploaded) {
      const up = await uploadWithProgress(supabase, path, file, (f) => patchUpload(key, { progress: f }), undefined, job.session).catch(() => null);
      if (!up) return stop("Upload failed. Check the connection.", true);
      if (!up.ok) return stop(up.error, !!up.retry, up.saved);
      job.uploaded = true;
    }
    if (!jobs.current.has(key)) return void discardUpload(path); // Removed while it uploaded.
    // The server reads the first bytes before the file may be sent (0761).
    patchUpload(key, { status: "checking", progress: 1 });
    const v = await verifyUpload(path).catch(() => null);
    if (!v) return stop("Uploaded, but not checked yet.", true, 1);
    if (!v.ok) {
      stop(v.error, false);
      patchUpload(key, { path: undefined });
      return;
    }
    job.state = "done";
    patchUpload(key, {
      status: "done",
      file: { storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size },
    });
  }

  const stoppedWords = (u: Upload) => (u.retry && u.progress > 0 && u.progress < 1 ? `Stopped at ${Math.round(u.progress * 100)}%` : u.error);

  /** The chip's way on: a file already in the chat, or an upload the connection stopped. */
  const uploadAgain = (u: Upload) =>
    (u.status === "held" || (u.status === "failed" && u.retry)) && (
      <Button variant="outline" size="sm" onClick={() => void runUpload(u.key)}>
        {u.status === "held" ? "Send anyway" : u.progress > 0 ? "Resume" : "Try again"}
      </Button>
    );

  function removeUpload(u: Upload) {
    setUploads((x) => x.filter((y) => y.key !== u.key));
    jobs.current.delete(u.key);
    dropPreview(u.preview);
    // An uploaded file nobody will send is deleted now, not left for the
    // nightly sweep. The server deletes only the caller's own, unattached file.
    if (u.path && u.status !== "uploading" && u.status !== "held") void discardUpload(u.path);
  }

  function onDragOver(e: DragEvent<HTMLDivElement>) {
    if (!Array.from(e.dataTransfer.types).includes("Files")) return;
    e.preventDefault();
    setDragging(true);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    setDragging(false);
    void addFiles(e.dataTransfer.files);
  }

  function pickAttach(item: AttachItem) {
    if (item === "doc") fileRef.current?.click();
    else if (item === "media") mediaRef.current?.click();
    else if (item === "camera") {
      setProblem(null);
      setCamera("photo");
    }
    else if (item === "audio") audioRef.current?.click();
    else if (item === "sticker") stickerRef.current?.click();
    else if (item === "record") setLinking(true);
    else setCard(item);
  }

  /** A sticker is one picture sent at once, with no text and no bubble (cards.ts). */
  async function sendSticker(file: File | undefined) {
    if (stickerRef.current) stickerRef.current.value = "";
    if (!file) return;
    const bad = attachmentProblem(file);
    if (bad) return setProblem(`${file.name}: ${bad}`);
    if (!file.type.startsWith("image/")) return setProblem("A sticker is made from a picture (PNG, JPG, WebP or GIF).");
    setProblem(null);
    setStickering(true);
    const key = crypto.randomUUID();
    const path = attachmentPath(conversationId, file.name, key);
    const up = await uploadWithProgress(supabase, path, file, () => {});
    if (!up.ok) {
      setStickering(false);
      return setProblem(up.error);
    }
    const v = await verifyUpload(path);
    if (!v.ok) {
      setStickering(false);
      return setProblem(v.error);
    }
    await onSend(STICKER_TOKEN, [{ storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size }]);
    setStickering(false);
  }

  /** A recorded clip: uploaded, checked (0761) and posted on its own, like a sticker. */
  async function sendClip(shot: File, caption: string | null = null): Promise<boolean> {
    // A camera photo is shrunk like a gallery one; a video clip passes through.
    const file = await shrinkImage(shot);
    const bad = attachmentProblem(file);
    if (bad) {
      setProblem(`${file.name}: ${bad}`);
      return false;
    }
    setProblem(null);
    const key = crypto.randomUUID();
    const path = attachmentPath(conversationId, file.name, key);
    const up = await uploadWithProgress(supabase, path, file, () => {});
    if (!up.ok) {
      setProblem(up.error);
      return false;
    }
    const v = await verifyUpload(path);
    if (!v.ok) {
      setProblem(v.error);
      return false;
    }
    const body = caption ? withTokens(caption) : null;
    const ok = await onSend(body, [{ storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size }]);
    if (!ok) void discardUpload(path);
    return ok;
  }

  async function submit() {
    if (busy || uploading) return;
    const body = text.trim() ? withTokens(text.trim()) : null;
    const files = uploads.filter((u) => u.status === "done" && u.file).map((u) => u.file!);
    if (!body && files.length === 0) return;
    if (body && body.length > MESSAGE_MAX) {
      setProblem(`A message can be at most ${MESSAGE_MAX.toLocaleString("en-IN")} characters.`);
      return;
    }
    setBusy(true);
    setProblem(null);
    const ok = await onSend(body, files);
    setBusy(false);
    if (ok) {
      setText("");
      // A file that stopped half way did not go with this message: it stays, to be resumed.
      const gone = uploads.filter((u) => !(u.status === "failed" && u.retry));
      for (const u of gone) {
        dropPreview(u.preview);
        jobs.current.delete(u.key);
      }
      setUploads((now) => now.filter((x) => !gone.some((u) => u.key === x.key)));
      setPicked(new Map());
      editor?.chain().clearContent().unsetAllMarks().focus().run();
    }
  }

  /** Keys the box takes before the editor: ↑ to edit the last message, and the member list. True = taken. */
  function onKeyDown(e: globalThis.KeyboardEvent): boolean {
    if (
      onEditLast &&
      e.key === "ArrowUp" &&
      !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey &&
      text === "" &&
      uploads.length === 0 &&
      onEditLast()
    ) {
      e.preventDefault();
      return true;
    }
    if (mention && candidates.length > 0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setHi((h) => (h + (e.key === "ArrowDown" ? 1 : candidates.length - 1)) % candidates.length);
        return true;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pickMention(candidates[hi]);
        return true;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMention(null);
        return true;
      }
    }
    // ONE BACKSPACE TAKES A WHOLE MENTION (artifact "Blue Mentions"): with the
    // caret right after a blue name, the name goes at once, as in Slack.
    if (editor && e.key === "Backspace" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && editor.state.selection.empty) {
      const { $from } = editor.state.selection;
      if ($from.parent.isTextblock) {
        const hit = mentionSpans(blockText($from.parent), mentionSource(editor)).find((s) => s.to === $from.parentOffset);
        if (hit) {
          e.preventDefault();
          editor.chain().focus().deleteRange({ from: $from.start() + hit.from, to: $from.start() + hit.to }).run();
          return true;
        }
      }
    }
    // Ctrl+B / I / U are the editor's own keys. ENTER NEVER SENDS (user
    // 2026-11-13: "enter key press panna msg send aaga kudathu"): the editor
    // makes a new line; only the Send button sends. The hub root's
    // data-focus-scope="off" keeps the app-wide Enter-advance out of the box.
    return false;
  }
  /**
   * A PASTED SCREENSHOT IS AN ATTACHMENT (user 2026-11-25: "screenshot eduthuttu
   * paste panna paste aagala"). ProseMirror only understands text and HTML, so
   * an image on the clipboard — Win+Shift+S, PrtScn, "Copy image" — was
   * dropped without a word. Any FILE on the clipboard now goes the same way as
   * the paperclip and a drop (`addFiles`: same checks, same chips). Text pastes
   * exactly as before: when the clipboard holds no file, this declines and the
   * editor handles it. A screenshot arrives named "image.png", so it is renamed
   * by the time it was pasted, the way the phone names a photo.
   */
  function onPaste(e: ClipboardEvent): boolean {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length === 0) return false;
    // Copying an image from a web page also puts its HTML on the clipboard;
    // the file is what was meant, so the text half is not inserted as well.
    e.preventDefault();
    const stamp = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const named = files.map((file, i) => {
      if (file.name && file.name !== "image.png" && file.name !== "image.jpeg") return file;
      const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
      const when = `${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())} ${pad(stamp.getHours())}.${pad(stamp.getMinutes())}.${pad(stamp.getSeconds())}`;
      return new File([file], `Screenshot ${when}${files.length > 1 ? ` (${i + 1})` : ""}.${ext}`, { type: file.type });
    });
    void addFiles(named);
    return true;
  }
  useEffect(() => {
    keyRef.current = onKeyDown;
    pasteRef.current = onPaste;
    runRef.current = runUpload;
  });
  // The internet is back: every upload it stopped carries on by itself.
  useEffect(() => {
    const live = jobs.current;
    const on = () => {
      for (const [key, j] of live) if (j.state === "stopped") void runRef.current(key);
    };
    window.addEventListener("online", on);
    return () => window.removeEventListener("online", on);
  }, []);

  const hasText = text.trim().length > 0;
  /* THE ICONS STEP BELOW A LONG MESSAGE (user 2026-11-25, screenshot 122512,
     artifact "Thread Reply Box", option A). The pill keeps 156px on its right
     for 📹 🎤 Aa 📎 at every height; in the ~330px thread panel that left the
     words ~120px, one or two Tamil words a line, and the box grew until the
     thread was gone. With `stackTools`, once the text wraps the icons sit in a
     strip under it (Slack's box), the words take the full width, and the box
     stops at about six lines and scrolls inside. LATCHED: it goes back only when
     the box is empty — the wider text can fit on one line again, and switching
     back on that would flip the layout with every keystroke. */
  const [tall, setTall] = useState(false);
  if (tall && !hasText) setTall(false);
  const stacked = chat && stackTools && tall && hasText;
  /* SLACK'S BOX FOR A LONG THREAD REPLY (user 2026-11-28, screenshots 142843 /
     142854, artifact "Thread Long Reply", option A): once a thread reply wraps,
     the pill gives way to the plain box a channel uses, which is Slack's —
     formatting bar on top, the text growing to about three quarters of the
     panel and scrolling inside, "Also send to #channel" and the icons with Send
     underneath. It returns to the pill when the box is emptied (Send clears
     it). Only the drawing switches: `chat` still decides the keys, the
     placeholder and the draft, so nothing about sending changes. Replaces the
     2026-11-25 "icons step below" strip, which stopped the box at six lines. */
  const boxChat = chat && !stacked;
  useEffect(() => {
    if (!stackTools || !editor) return;
    let dom: HTMLElement;
    try {
      dom = editor.view.dom as HTMLElement;
    } catch {
      return; // the editor's view is not mounted yet
    }
    // One line is ~21px (24px on a phone); a second line passes 30.
    const ro = new ResizeObserver(() => {
      if (dom.offsetHeight > 30) setTall(true);
    });
    ro.observe(dom);
    return () => ro.disconnect();
  }, [stackTools, editor]);
  const canSend = !busy && !uploading && (text.trim().length > 0 || uploads.some((u) => u.status === "done"));

  const formatButtons = FORMAT.map((f) => (
    <span key={f.label} className="flex items-center">
      {f.sep && <span aria-hidden className="mx-1 h-5 w-px bg-border" />}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        // mousedown would move focus off the box and lose the selection
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runFormat(f.key)}
        aria-label={f.label}
        // Lit while that format is on at the caret (user 2026-11-16).
        aria-pressed={!!active?.[f.key]}
        title={f.keys ? `${f.label} (${f.keys})` : f.label}
        className={cn(active?.[f.key] && "bg-primary-soft text-primary hover:bg-primary-soft")}
      >
        <f.icon className="h-4 w-4" />
      </Button>
    </span>
  ));

  return (
    <div
      ref={rootRef}
      className={cn(
        "relative bg-surface",
        chat ? "px-2 py-2" : "border-t border-border p-3",
        dragging && "bg-primary-soft/40 ring-2 ring-inset ring-primary",
        // THE BOX FITS THE PANEL (user 2026-11-28, screenshot 143536, artifact
        // "Thread Box Fit", option A): the long-reply box was capped at 55% of
        // the WINDOW, so on a 768px laptop its icon row and Send went under the
        // taskbar. Now the whole composer is capped at three quarters of the
        // thread panel and only the text area gives way (min-h-0 flex-1, below).
        stacked && "flex max-h-[75%] min-h-0 flex-col",
      )}
      onDragOver={onDragOver}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {header}
      {dragging && (
        <p className="pointer-events-none absolute inset-x-3 top-1 text-center text-xs font-medium text-primary" aria-live="polite">
          Drop files to attach them
        </p>
      )}
      {linkAsk !== null && (
        <form
          onSubmit={applyLink}
          aria-label="Add a link"
          className="absolute bottom-full left-3 right-3 z-20 mb-1 flex max-w-md items-center gap-2 rounded-lg border border-border bg-surface p-2 shadow-lg"
        >
          <Input
            type="url"
            autoFocus
            value={linkAsk}
            onChange={(e) => setLinkAsk(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setLinkAsk(null);
                editor?.commands.focus();
              }
            }}
            aria-label="Web address"
            placeholder="https://"
            className="min-w-0 flex-1"
          />
          <Button type="submit" size="sm">
            Add link
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setLinkAsk(null);
              editor?.commands.focus();
            }}
          >
            Cancel
          </Button>
        </form>
      )}
      {mention && candidates.length > 0 && (
        <MentionList
          candidates={candidates}
          oftenCount={mentionOftenCount(candidates, mention.query, frequentMentions)}
          hi={hi}
          onPick={pickMention}
          style={mention.at ?? undefined}
          className={mention.at ? "absolute z-20" : "absolute bottom-full left-3 z-20 mb-1"}
        />
      )}

      {uploads.length > 0 && (
        <ul className="mb-2 flex flex-wrap items-start gap-2" aria-label="Attachments">
          {uploads.map((u) =>
            u.preview ? (
              /* A PICTURE: the image itself, 80px square, size in its corner, the ✕
                 on top, the upload bar along its foot. A failed one keeps its picture
                 with a red edge and says why underneath. */
              <li key={u.key} className={u.status === "failed" || u.status === "held" ? "w-28" : "w-20"} title={u.name}>
                <div
                  className={cn(
                    "relative h-20 w-20 overflow-hidden rounded-md border bg-surface-muted",
                    u.status === "failed" ? "border-danger" : u.status === "held" ? "border-warning" : "border-border",
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview, not a served image */}
                  <img
                    src={u.preview}
                    alt={u.name}
                    className={cn("h-full w-full object-cover", u.status !== "done" && "opacity-70")}
                  />
                  <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[10px] font-semibold text-white">
                    {fileSize(u.size)}
                  </span>
                  {(u.status === "uploading" || u.status === "checking") && (
                    <span className="absolute inset-0 flex items-center justify-center" aria-live="polite">
                      <Loader2 className="h-5 w-5 animate-spin text-white drop-shadow" aria-hidden />
                      <span className="sr-only">{u.status === "checking" ? "Checking…" : `${Math.round(u.progress * 100)}%`}</span>
                    </span>
                  )}
                  {u.status === "uploading" && (
                    <span
                      role="progressbar"
                      aria-label={`Uploading ${u.name}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(u.progress * 100)}
                      className="absolute inset-x-0 bottom-0 block h-1 bg-black/30"
                    >
                      <span className="block h-full bg-primary transition-[width]" style={{ width: `${Math.round(u.progress * 100)}%` }} />
                    </span>
                  )}
                  {/* button-shape: exempt -- a round close chip on a picture */}
                  <button
                    type="button"
                    onClick={() => removeUpload(u)}
                    aria-label={`Remove ${u.name}`}
                    className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white hover:bg-danger"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                {u.status === "failed" && <p className="my-0.5 text-[10px] leading-tight text-danger">{stoppedWords(u)}</p>}
                {u.status === "held" && <p className="my-0.5 text-[10px] leading-tight text-warning">Already in this chat</p>}
                {uploadAgain(u)}
              </li>
            ) : (
            <li
              key={u.key}
              className={cn(
                "flex items-center gap-2 rounded-md border px-2 py-1 text-xs",
                u.status === "failed" || u.status === "held" ? "max-w-full flex-wrap" : "max-w-[16rem]",
                u.status === "failed" ? "border-danger text-danger" : u.status === "held" ? "border-warning bg-warning-soft" : "border-border bg-surface-muted",
              )}
            >
              {u.status === "uploading" || u.status === "checking" ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
              ) : (
                <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block break-all">{u.name}</span>
                {u.status === "uploading" && (
                  <span
                    role="progressbar"
                    aria-label={`Uploading ${u.name}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(u.progress * 100)}
                    className="mt-0.5 block h-1 overflow-hidden rounded-full bg-border"
                  >
                    <span className="block h-full bg-primary transition-[width]" style={{ width: `${Math.round(u.progress * 100)}%` }} />
                  </span>
                )}
              </span>
              <span className={cn("shrink-0", u.status === "held" ? "text-warning" : "text-muted-foreground")} aria-live="polite">
                {u.status === "failed"
                  ? stoppedWords(u)
                  : u.status === "held"
                    ? "Already in this chat"
                  : u.status === "uploading"
                    ? `${Math.round(u.progress * 100)}%`
                    : u.status === "checking"
                      ? "Checking…"
                      : fileSize(u.size)}
              </span>
              {uploadAgain(u)}
              <button
                type="button"
                onClick={() => removeUpload(u)}
                aria-label={`Remove ${u.name}`}
                className="shrink-0 text-muted-foreground hover:text-danger"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
            ),
          )}
        </ul>
      )}

      {/* WHATSAPP'S ROW IN A CHAT (user 2026-10-31, the Pulse Attach Menu
          mockup): 📎 · 😊 · a "Type a message" pill · Send, on one line. The
          action row below is `contents` there, so its buttons join this row
          and `order-*` puts them in WhatsApp's places; the formatting bar and
          the @ button stand down (Ctrl+B / I / U and typing @ still work).
          A channel keeps the box with its toolbar. */}
      {boxChat && aaOn && (
        <div
          role="toolbar"
          aria-label="Formatting"
          // A phone has no Aa to shut it again (the pill drops Aa there), so the bar stays desktop-only.
          className="scrollbar-none mb-1.5 flex items-center gap-0.5 overflow-x-auto rounded-lg border border-border bg-surface-muted px-1 py-0.5 max-md:hidden"
        >
          {formatButtons}
        </div>
      )}
      <div
        className={cn(
          boxChat
            ? "relative flex items-end gap-2"
            : "rounded-lg border border-border bg-surface focus-within:border-primary focus-within:ring-1 focus-within:ring-primary",
          stacked && "flex min-h-0 flex-col",
        )}
      >
        {/* PULSE COMPACT (user 2026-10-31): in a chat the formatting buttons
            join the action row under the box instead of a bar of their own. */}
        {format !== "off" && !boxChat && (
          <div
            role="toolbar"
            aria-label="Formatting"
            className={cn(
              "flex-wrap items-center gap-0.5 rounded-t-lg border-b border-border bg-surface-muted px-1 py-0.5",
              format === "on" ? "flex" : "hidden md:flex",
            )}
          >
            {formatButtons}
          </div>
        )}
        {/* caps-input: exempt -- a chat message is prose, not a stored value (lib/comms/types.ts) */}
        {/* 16px ON A PHONE (user 2026-11-18, iPhone screenshots: the Send button
            "visible aagala"). iOS zooms the page in when a box under 16px takes
            focus, and the zoomed page pushed Send off the right edge. The rule
            every field already follows (globals.css, "Form controls change at
            md+ only"); this box is a contenteditable, so it never inherited it. */}
        {/* THE PILL STAYS (user 2026-11-20, screenshot: "apply this type box",
            after trying the Slack box and a one-line row the same day). It
            grows taller for long messages — see below for how far — then
            scrolls; it was 128px / 112px. */}
        {/* THE BOX FITS THE TEXT (user 2026-11-20, screenshot of a long Tamil
            letter scrolling inside the box: "text evlo irukku athukku set
            aagaramari box expand aaganum"; artifact "Pulse – Box fits the
            text", option A). It grows line by line up to the chat's own height
            (half the screen on a phone, where the keyboard holds the rest) and
            scrolls only past that; the message list above gives up the room.
            Replaces the 45dvh / 33dvh cap and its ⤢ expand button, which only a
            press could open — a box that is always as tall as it can be has
            nothing left to expand. */}
        {/* The live-formatting box (Tiptap). The ProseMirror area inside takes
            the keys; this wrapper only draws the pill / the plain box. */}
        <EditorContent
          editor={editor}
          onClick={() => editor?.commands.focus()}
          className={
            boxChat
              ? cn(
                  "order-3 max-h-[calc(100dvh-210px)] min-h-[44px] min-w-0 flex-1 cursor-text overflow-y-auto rounded-3xl border-2 border-transparent bg-[#f0f2f5] py-2.5 pl-11 pr-[156px] text-base focus-within:border-primary md:text-sm focus-within:bg-surface dark:bg-surface-muted max-md:max-h-[50dvh] max-md:pr-[120px]",
                  // A phone gives the words the 📹 🎤 room back once typing starts.
                  // PHONE PILL (user 2026-11-20, screenshot: "Type a / message" on
                  // two lines): no Aa on a phone, so the pill keeps 📹 🎤 📎 only.
                  hasText && "max-md:pr-[48px]",
                  // `peer`: the icon strip below follows the pill's focus colour.
                  "peer",
                  clipKind && "hidden",
                )
              : cn(
                  "max-h-[calc(100dvh-210px)] min-h-14 w-full cursor-text overflow-y-auto px-3 py-2 text-base max-md:max-h-[50dvh] md:text-sm",
                  // The thread's Slack box: the text takes what the panel leaves.
                  stacked && "max-h-none min-h-0 flex-1 max-md:max-h-none",
                )
          }
        />
        {clipKind && (
          <ClipRecorder
            key={clipKind}
            kind={clipKind}
            onSend={sendClip}
            onClose={() => setClipKind(null)}
            onProblem={setProblem}
          />
        )}
        {camera && (
          <CameraScreen
            key={camera}
            initialMode={camera}
            members={members}
            meId={meId}
            frequentMentions={frequentMentions}
            onSend={sendClip}
            onClose={() => setCamera(null)}
            onProblem={setProblem}
            onGallery={() => {
              setCamera(null);
              mediaRef.current?.click();
            }}
          />
        )}
        <div className={cn(boxChat ? (clipKind ? "hidden" : "contents") : "relative flex flex-wrap items-center gap-0.5 px-1 pb-1", !boxChat && clipKind && "hidden")}>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={ACCEPT_ATTR}
            className="hidden"
            onChange={(e) => void addFiles(e.target.files, { original: true })}
            aria-hidden
            tabIndex={-1}
          />
          {/* The 📎 menu's own choosers. Documents keep the full list; the
              others narrow the dialog to their kind. Every file is still
              checked by attachmentProblem and, on the server, by its bytes. */}
          <input ref={mediaRef} type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,.mp4,.mov,.webm" className="hidden" aria-hidden tabIndex={-1} onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
          <input ref={audioRef} type="file" multiple accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/wav,audio/x-wav,audio/webm,.mp3,.m4a,.aac,.ogg,.wav" className="hidden" aria-hidden tabIndex={-1} onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
          <input ref={stickerRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" aria-hidden tabIndex={-1} onChange={(e) => void sendSticker(e.target.files?.[0])} />
          <span title={`Attach: ${ATTACHMENT_TYPES_LABEL}`} className={cn(boxChat && "absolute bottom-[5px] right-14 z-10")}>
            <AttachMenu onPick={pickAttach} disabled={stickering} />
          </span>
          {/* button-shape: exempt -- in a chat, a 34px icon inside the message pill, the same box as the 😊 and 📎 beside it */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            // Keeps focus (and the phone keyboard) on the box.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (boxChat) {
                writeAa(!aaOn);
                return;
              }
              // What "auto" is showing right now decides which way Aa flips it.
              // responsive: exempt -- reads the width in a click handler to match what CSS is showing; it chooses no layout
              const shown = format === "on" || (format === "auto" && window.matchMedia("(min-width: 768px)").matches);
              setFormat(shown ? "off" : "on");
            }}
            aria-label="Show or hide formatting"
            aria-expanded={boxChat ? aaOn : format === "auto" ? undefined : format === "on"}
            title="Show or hide formatting"
            className={cn(
              "text-[15px] font-bold underline underline-offset-[3px]",
              boxChat && "absolute bottom-[5px] right-[92px] z-10 h-[34px] w-[34px] text-[#54656f] max-md:hidden dark:text-[#aebac1]",
              boxChat && aaOn && "bg-primary-soft text-primary dark:text-primary",
            )}
          >
            <span aria-hidden>Aa</span>
          </Button>
          {/* SLACK'S 📹 AND 🎤 (2026-11-20, artifact "Pulse Audio Video Clips"):
              left of Aa in the pill. On a phone they step aside while the
              operator types, so the words keep the room. */}
          {(["video", "audio"] as const).map((k) => (
            // button-shape: exempt -- in a chat, a 34px icon inside the message pill, the same box as the 😊 and 📎 beside it
            <Button
              key={k}
              type="button"
              variant="ghost"
              size="icon"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setProblem(null);
                if (k === "video") setCamera("video");
                else setClipKind(k);
              }}
              disabled={busy || uploading}
              aria-label={k === "video" ? "Record a video clip" : "Record a voice clip"}
              title={k === "video" ? "Record a video clip" : "Record a voice clip"}
              className={cn(
                boxChat && "absolute bottom-[5px] z-10 h-[34px] w-[34px] text-[#54656f] dark:text-[#aebac1]",
                boxChat && (k === "video" ? "right-[164px] max-md:right-[128px]" : "right-[128px] max-md:right-[92px]"),
                boxChat && hasText && "max-md:hidden",
              )}
            >
              {k === "video" ? <Video className={boxChat ? "h-5 w-5" : "h-4 w-4"} /> : <Mic className={boxChat ? "h-5 w-5" : "h-4 w-4"} />}
            </Button>
          ))}
          {/* button-shape: exempt -- in a chat, the 34px 😊 inside the message pill (WhatsApp's row, 2026-10-31) */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={(e) => {
              const btn = e.currentTarget;
              setEmojiAt((cur) => (cur ? null : btn));
            }}
            aria-label="Emoji"
            aria-expanded={!!emojiAt}
            title="Emoji"
            className={cn(boxChat && "absolute bottom-[5px] left-1 z-10 h-[34px] w-[34px] text-[#54656f] dark:text-[#aebac1]")}
          >
            <Smile className={boxChat ? "h-5 w-5" : "h-4 w-4"} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onMouseDown={(e) => e.preventDefault()}
            onClick={startMention}
            aria-label="Mention someone"
            title="Mention someone (@)"
            className={cn(boxChat && "hidden")}
          >
            <AtSign className="h-4 w-4" />
          </Button>
          {!boxChat && <span className="flex-1" />}
          {boxChat ? (
            // button-shape: exempt -- Pulse's round Send (user 2026-10-29, the colourful redesign), a single glyph in a circle like every chat app's
            <button
              type="button"
              // Keeps focus (and so the phone keyboard) on the box.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void submit()}
              disabled={!canSend}
              aria-label="Send message"
              title="Send"
              className={cn(
                "order-4 flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                // 42px, in the brand blue (user 2026-11-02, the chat-theme artifact).
                canSend ? "bg-primary hover:bg-primary/90" : "bg-muted-foreground/40",
              )}
            >
              {busy ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : <Send className="h-[18px] w-[18px]" />}
            </button>
          ) : (
            <Button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => void submit()} disabled={!canSend} aria-label="Send message" title="Send">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </Button>
          )}
          {emojiAt && (
            <ComposerEmojiPanel anchor={emojiAt} onClose={() => setEmojiAt(null)} onPick={(emoji) => insertAtCaret(emoji)} />
          )}
        </div>
        {footer && !boxChat && <div className="border-t border-border px-3 py-1.5">{footer}</div>}
      </div>
      {footer && boxChat && <div className="pl-4 pt-1.5">{footer}</div>}
      <div
        className={cn(
          "mt-1 items-center justify-between gap-2 text-[11px] text-muted-foreground",
          chat && !problem && uploads.length === 0 ? "hidden" : "flex",
        )}
      >
        <span>
          {problem ? (
            <span className="text-danger" role="alert">
              {problem}
            </span>
          ) : uploads.length > 0 ? (
            ATTACHMENT_TYPES_LABEL
          ) : (
            // Keyboard tips — a phone has no Shift key or file drop to explain.
            <span className="max-md:hidden">Click Send to send · Enter for a new line · Ctrl+B bold · Ctrl+I italic · Ctrl+U underline · drop files to attach</span>
          )}
        </span>
      </div>
      <RecordPickerSheet open={linking} onClose={() => setLinking(false)} onPick={insertRecord} />
      <ContactSheet
        open={card === "contact"}
        meId={meId}
        onClose={() => setCard(null)}
        onPick={(p) => {
          setCard(null);
          void onSend(contactBody(p.id, p.full_name ?? "Someone"), []);
        }}
      />
      <PollSheet open={card === "poll"} conversationId={conversationId} onClose={() => setCard(null)} onSent={() => onPosted?.()} />
      <EventSheet open={card === "event"} conversationId={conversationId} onClose={() => setCard(null)} onSent={() => onPosted?.()} />
    </div>
  );
}
