"use client";

import { useEffect, useRef, useState, useTransition, type KeyboardEvent, type MouseEvent } from "react";
import { FileText, Hash, Loader2, Lock, Send, Smile, Users, X } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Truncated } from "@/components/ui/truncated";
import { useToast } from "@/components/ui/toast";
import { forwardMessage, forwardTargets, type ForwardTarget } from "@/lib/comms/forward-actions";
import { sendConfirmed, sendKey } from "@/lib/comms/send-key";
import { nameCase } from "@/lib/comms/name-case";
import { plainText, type CommMessage } from "@/lib/comms/types";
import { cn } from "@/lib/utils";
import { avatarStyle } from "./conversation-list";
import { ComposerEmojiPanel } from "./emoji-picker";
import { Face } from "./person-photo";

const MAX_PICK = 10;
const NOTE_MAX = 2000;

const targetLabel = (t: ForwardTarget) =>
  t.kind === "channel" ? `#${t.title}` : t.kind === "direct" ? nameCase(t.title) : t.title;

function TargetFace({ target: t, small = false }: { target: ForwardTarget; small?: boolean }) {
  const size = small ? "h-5 w-5" : "h-8 w-8";
  const icon = small ? "h-3 w-3" : "h-4 w-4";
  if (t.kind === "channel") {
    return (
      <span aria-hidden className={cn("flex shrink-0 items-center justify-center rounded-md bg-surface-muted text-muted-foreground", size)}>
        {t.visibility === "private" ? <Lock className={icon} /> : <Hash className={icon} />}
      </span>
    );
  }
  if (t.kind === "group") {
    return (
      <span aria-hidden className={cn("flex shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary", size)}>
        <Users className={icon} />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      style={avatarStyle(t.title)}
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--ink)] font-bold text-white",
        size,
        small ? "text-[9px]" : "text-[11px]",
      )}
    >
      <Face userId={t.other_user_id} name={t.title} />
    </span>
  );
}

/**
 * FORWARD THIS MESSAGE (user 2026-11-23, artifact "Pulse: Forward With a
 * Message", option A). To, a real message box, then the message being forwarded.
 * It was a chat list with a one-line note under it, so there was no room to write.
 *
 * Chats open under To on a click, on typing or on ↓, recent first. A pick becomes
 * a name with an ✕, up to ten; Backspace in an empty To takes the last one off.
 * Enter in the message box is a new line; Ctrl+Enter or Forward sends. Each chosen
 * chat gets the note and the message's text and files as a new message marked
 * "Forwarded" (lib/comms/forward-actions.ts). Several ticked messages (Select
 * messages, 2026-11-20) go in one forward, each as its own message, oldest first.
 */
export function ForwardSheet({ messages, onClose }: { messages: CommMessage[]; onClose: () => void }) {
  const toast = useToast();
  const open = messages.length > 0;
  const message = messages.length === 1 ? messages[0] : null;
  const [targets, setTargets] = useState<ForwardTarget[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [caption, setCaption] = useState("");
  const [emojiAt, setEmojiAt] = useState<HTMLElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void forwardTargets().then((r) => {
      if (!live) return;
      if (r.ok) setTargets(r.targets);
      else setLoadError(r.error);
    });
    return () => {
      live = false;
    };
  }, [open]);

  function reset() {
    setQ("");
    setPicked([]);
    setCaption("");
    setListOpen(false);
    setHi(0);
    setEmojiAt(null);
    setError(null);
  }

  function close() {
    if (pending) return;
    reset();
    onClose();
  }

  // What is being sent on: the first words, then how many photos and files.
  const all = messages.flatMap((m) => m.attachments);
  const photos = all.filter((a) => a.mime_type.toLowerCase().startsWith("image/")).length;
  const others = all.length - photos;
  const snippet = message?.body ? plainText(message.body, new Map()).replace(/\s+/g, " ").trim().slice(0, 240) : "";
  const parts = [
    messages.length > 1 ? `${messages.length} messages` : "",
    photos ? (photos === 1 ? "1 photo" : `${photos} photos`) : "",
    others ? (others === 1 ? "1 file" : `${others} files`) : "",
  ].filter(Boolean);
  const lower = q.trim().toLowerCase();
  const shown = (targets ?? []).filter(
    (t) => !picked.includes(t.id) && (!lower || t.title.toLowerCase().includes(lower)),
  );
  const byId = new Map((targets ?? []).map((t) => [t.id, t]));
  const full = picked.length >= MAX_PICK;
  const at = Math.min(hi, Math.max(0, shown.length - 1));

  function pick(id: string) {
    setError(null);
    setPicked((prev) => (prev.includes(id) || prev.length >= MAX_PICK ? prev : [...prev, id]));
    setQ("");
    setHi(0);
    setListOpen(false);
    toRef.current?.focus();
  }

  function unpick(id: string) {
    setPicked((prev) => prev.filter((x) => x !== id));
    toRef.current?.focus();
  }

  function onToKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Backspace" && !q && picked.length > 0) {
      e.preventDefault();
      setPicked((prev) => prev.slice(0, -1));
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      if (!listOpen) setListOpen(true);
      else if (shown.length > 0) setHi((at + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (listOpen && shown[at] && !full) pick(shown[at].id);
      else if (!listOpen) noteRef.current?.focus();
      return;
    }
    if (e.key === "Escape" && listOpen) {
      // The list only; a second Esc closes the box.
      e.preventDefault();
      e.stopPropagation();
      setListOpen(false);
    }
  }

  function insertEmoji(emoji: string) {
    const el = noteRef.current;
    const from = el?.selectionStart ?? caption.length;
    const to = el?.selectionEnd ?? caption.length;
    const next = `${caption.slice(0, from)}${emoji}${caption.slice(to)}`;
    if (next.length > NOTE_MAX) return;
    setCaption(next);
    requestAnimationFrame(() => {
      el?.setSelectionRange(from + emoji.length, from + emoji.length);
    });
  }

  function send() {
    if (!open || picked.length === 0 || pending) return;
    start(async () => {
      setError(null);
      // The same forward to the same chat keeps its id until it is confirmed (send-key.ts).
      const note = caption.trim() || null;
      const message_ids = messages.map((m) => m.id);
      const keyOf = (id: string) => JSON.stringify(["forward", id, note, ...message_ids]);
      const r = await forwardMessage({
        message_ids,
        targets: picked.map((id) => ({ conversation_id: id, client_id: sendKey(keyOf(id)) })),
        caption: note,
      }).catch(() => ({ ok: false as const, error: "No answer from the server. Check your internet and press Forward again; it will not be sent twice." }));
      if (!r.ok) {
        setError(r.error);
        return;
      }
      for (const id of picked) if (!r.failed.includes(id)) sendConfirmed(keyOf(id));
      if (r.sent === 0) {
        setError(r.error ?? "Nothing was forwarded. Try again.");
        return;
      }
      toast.success(r.sent === 1 ? "Forwarded." : `Forwarded to ${r.sent} chats.`);
      if (r.failed.length > 0) {
        // Only the chats that missed it stay picked, so Forward again reaches those alone.
        setPicked(r.failed);
        setError(`${r.failed.length} chat${r.failed.length === 1 ? "" : "s"} could not be reached. ${r.error ?? ""}`.trim());
        return;
      }
      reset();
      onClose();
    });
  }

  return (
    <Sheet
      open={open}
      onClose={close}
      title={messages.length > 1 ? `Forward ${messages.length} messages` : "Forward this message"}
      size="sm"
      alignToPane
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={send} disabled={pending || picked.length === 0}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Forward
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="relative">
          <div
            onClick={() => toRef.current?.focus()}
            className="flex min-h-10 flex-wrap items-center gap-1 rounded-control border border-border-strong bg-surface px-1.5 py-1 focus-within:border-primary focus-within:ring-2 focus-within:ring-ring/40"
          >
            {picked.map((id) => {
              const t = byId.get(id);
              if (!t) return null;
              const label = targetLabel(t);
              return (
                <span key={id} className="inline-flex h-7 max-w-full items-center gap-1 rounded-md bg-primary-soft pl-1 text-sm font-semibold text-primary">
                  <TargetFace target={t} small />
                  <Truncated text={label} className="min-w-0 max-w-44" />
                  <button
                    type="button"
                    tabIndex={-1}
                    // Keeps the caret in To.
                    onMouseDown={(e: MouseEvent) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      unpick(id);
                    }}
                    aria-label={`Remove ${label}`}
                    className="flex h-7 w-6 items-center justify-center rounded-md hover:bg-primary/10"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </span>
              );
            })}
            {/* caps-input: exempt -- a search for a chat, not a stored value */}
            {/* autofill: exempt -- the attributes are set by hand below */}
            <input
              ref={toRef}
              type="search"
              value={q}
              autoFocus
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-form-type="other"
              role="combobox"
              aria-expanded={listOpen}
              aria-controls="forward-chats"
              aria-label="Forward to"
              placeholder={picked.length === 0 ? "Add a person or #channel" : ""}
              onChange={(e) => {
                setQ(e.target.value);
                setHi(0);
                setListOpen(true);
              }}
              onClick={() => setListOpen(true)}
              onBlur={() => setListOpen(false)}
              onKeyDown={onToKey}
              className="h-7 min-w-28 flex-1 bg-transparent px-1 text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>

          {listOpen && (
            <div
              id="forward-chats"
              role="listbox"
              aria-label="Chats"
              className="scrollbar-hairline absolute inset-x-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-lg"
            >
              {targets === null && !loadError && (
                <p className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading your chats…
                </p>
              )}
              {loadError && <p className="px-2 py-3 text-sm text-danger">{loadError}</p>}
              {full && <p className="px-2 py-3 text-sm text-muted-foreground">You can forward to {MAX_PICK} chats at a time.</p>}
              {!full && targets && shown.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">No chat matches.</p>}
              {!full &&
                shown.map((t, i) => (
                  <button
                    key={t.id}
                    type="button"
                    role="option"
                    aria-selected={i === at}
                    tabIndex={-1}
                    // mousedown, not click: To keeps focus, so its blur cannot close the list first.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(t.id);
                    }}
                    className={cn(
                      "flex h-11 w-full items-center gap-3 rounded-md px-2 text-left",
                      i === at ? "bg-primary-soft" : "hover:bg-surface-muted",
                    )}
                  >
                    <TargetFace target={t} />
                    <Truncated text={targetLabel(t)} className="min-w-0 flex-1 text-sm font-semibold text-foreground" />
                  </button>
                ))}
            </div>
          )}
        </div>

        <div className="rounded-control border border-border-strong bg-surface focus-within:border-primary focus-within:ring-2 focus-within:ring-ring/40">
          {/* caps-input: exempt -- a note is chat content, prose not a stored value (lib/comms/types.ts) */}
          <Textarea
            ref={noteRef}
            uppercase={false}
            rows={3}
            value={caption}
            maxLength={NOTE_MAX}
            onChange={(e) => setCaption(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                send();
              }
            }}
            placeholder="Add a message, if you'd like."
            aria-label="Message"
            className="min-h-20 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
          />
          <div className="flex items-center px-1 pb-1">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                const button = e.currentTarget;
                setEmojiAt((cur) => (cur ? null : button));
              }}
              aria-label="Insert an emoji"
              aria-expanded={!!emojiAt}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Smile className="h-[18px] w-[18px]" aria-hidden />
            </button>
          </div>
        </div>

        {/* In the flow, not floating: the panel opens upward and the sheet would clip it. */}
        {emojiAt && (
          <div className="relative [&>[role=dialog]]:static [&>[role=dialog]]:mb-0 [&>[role=dialog]]:w-full">
            <ComposerEmojiPanel anchor={emojiAt} onClose={() => setEmojiAt(null)} onPick={insertEmoji} />
          </div>
        )}

        <div className="rounded-lg border border-border px-3 py-2 text-sm">
          {message?.author_name && <span className="block font-semibold text-foreground">{nameCase(message.author_name)}</span>}
          {/* truncate-reveal: exempt -- a preview; the whole message is in the chat behind this box and is what gets sent */}
          {snippet && <span className="mt-0.5 line-clamp-4 break-words text-foreground">{snippet}</span>}
          {all.slice(0, 2).map((a) => (
            <span key={a.id} className="mt-1.5 flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-xs font-medium text-foreground">
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <Truncated text={a.file_name} className="min-w-0 flex-1" />
            </span>
          ))}
          {parts.length > 0 && <span className="mt-1 block text-xs text-muted-foreground">{parts.join(" · ")}</span>}
        </div>

        {error && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
