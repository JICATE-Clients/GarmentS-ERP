"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { SmilePlus } from "lucide-react";
import type { CommReaction } from "@/lib/comms/types";
import { emojiName } from "@/lib/comms/emoji";
import { cn } from "@/lib/utils";
import { AVATAR_TINT, avatarStyle } from "./conversation-list";
import { Face } from "./person-photo";

/**
 * WHO REACTED, WHATSAPP'S WAY (user 2026-11-19, artifact "Pulse – Who
 * reacted": "apply"). A click on a reaction chip opens this panel instead of
 * toggling your own reaction: the total, a tab for All and one per emoji with
 * its count, and every person with their face, name and the emoji they used.
 * Your own row says "Click to remove" and removes it; ☺+ adds one.
 *
 * Names come from the conversation's member list (`names`), the same map the
 * chip's tooltip reads — a person who has left shows as "Former user".
 * Esc or a click outside closes it and puts focus back on the chip.
 */
type Row = { userId: string; emoji: string };

export function ReactionsPanel({
  reactions,
  names,
  meId,
  anchor,
  alignRight,
  canAct,
  onRemove,
  onAdd,
  onClose,
}: {
  reactions: CommReaction[];
  names: Map<string, string | null>;
  meId: string;
  /** The chip that opened it — for up/down, outside clicks and focus return. */
  anchor: HTMLElement | null;
  /** My own bubble's chips sit on the right; the panel then grows leftward. */
  alignRight: boolean;
  /** False where the person may not react (read-only chat): rows are view-only. */
  canAct: boolean;
  onRemove: (emoji: string) => void;
  onAdd: (() => void) | null;
  onClose: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<string>("all");
  const [up] = useState(() => {
    if (!anchor || typeof window === "undefined") return true;
    const r = anchor.getBoundingClientRect();
    return r.top > 340 || window.innerHeight - r.bottom < 340;
  });

  const total = reactions.reduce((n, r) => n + r.count, 0);
  const multi = reactions.length > 1;
  const active = multi ? tab : reactions[0]?.emoji ?? "all";
  // Mine first (so "Click to remove" is where the eye lands), then in order.
  const rows: Row[] = reactions
    .filter((r) => active === "all" || r.emoji === active)
    .flatMap((r) => r.users.map((userId) => ({ userId, emoji: r.emoji })))
    .sort((a, b) => Number(b.userId === meId) - Number(a.userId === meId));

  // Kept whole inside the message row, as the emoji picker is.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const row = box.closest("[id^='msg-']");
    const b = row ? row.getBoundingClientRect() : { left: 0, right: window.innerWidth };
    const pad = 8;
    const r = box.getBoundingClientRect();
    if (r.left < b.left + pad) box.style.transform = `translateX(${b.left + pad - r.left}px)`;
    else if (r.right > b.right - pad) box.style.transform = `translateX(${b.right - pad - r.right}px)`;
  }, []);

  useEffect(() => {
    boxRef.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (boxRef.current?.contains(e.target as Node) || anchor?.contains(e.target as Node)) return;
      onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [anchor, onClose]);

  // The last reaction removed: nothing left to show.
  useEffect(() => {
    if (total === 0) onClose();
  }, [total, onClose]);

  function close() {
    onClose();
    anchor?.focus();
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  const tabs = [
    ...(multi ? [{ key: "all", label: "All", count: total }] : []),
    ...reactions.map((r) => ({ key: r.emoji, label: r.emoji, count: r.count })),
  ];

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label={`${total} ${total === 1 ? "reaction" : "reactions"}`}
      tabIndex={-1}
      onKeyDown={onKey}
      className={cn(
        "absolute z-30 flex w-[min(20rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-surface text-left shadow-lg outline-none",
        alignRight ? "right-0" : "left-0",
        up ? "bottom-full mb-1.5" : "top-full mt-1.5",
      )}
    >
      <p className="px-4 pb-1 pt-3 text-[13px] text-muted-foreground">
        {total} {total === 1 ? "reaction" : "reactions"}
      </p>
      <div role="tablist" aria-label="Reactions by emoji" className="flex flex-wrap gap-1.5 border-b border-border px-3.5 pb-2.5 pt-1">
        {onAdd && canAct && (
          // button-shape: exempt -- a 26px round chip in the panel's emoji row, WhatsApp's ☺+
          <button
            type="button"
            onClick={onAdd}
            aria-label="Add a reaction"
            title="Add a reaction"
            className="flex h-[26px] items-center rounded-full border border-border px-2 text-muted-foreground hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <SmilePlus className="h-4 w-4" aria-hidden />
          </button>
        )}
        {tabs.map((t) => (
          // button-shape: exempt -- a 26px emoji tab chip inside the panel, not an action button
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={active === t.key}
            onClick={() => setTab(t.key)}
            aria-label={t.key === "all" ? `All, ${t.count}` : `${emojiName(t.key)}, ${t.count}`}
            className={cn(
              "flex h-[26px] items-center gap-1 rounded-full border px-2.5 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active === t.key ? "border-primary bg-primary-soft text-primary" : "border-border hover:bg-surface-muted",
            )}
          >
            <span aria-hidden={t.key !== "all"}>{t.label}</span>
            <span className="tabular-nums text-[12px]">{t.count}</span>
          </button>
        ))}
      </div>
      <ul className="max-h-60 overflow-y-auto py-1" aria-label="People who reacted">
        {rows.map((r) => {
          const me = r.userId === meId;
          const name = me ? "You" : names.get(r.userId) || "Former user";
          const face = names.get(r.userId) || "?";
          const body = (
            <>
              <span
                aria-hidden
                style={avatarStyle(face)}
                className={cn("flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-[13px] font-bold", AVATAR_TINT)}
              >
                <Face userId={r.userId} name={face} />
              </span>
              <span className="min-w-0 flex-1">
                {/* truncate-reveal: exempt -- a person's name in a 20rem panel; the chip's tooltip names everyone in full */}
                <span className="block truncate text-[14.5px] text-foreground">{name}</span>
                {me && canAct && <span className="block text-xs text-muted-foreground">Click to remove</span>}
              </span>
              <span className="text-[22px] leading-none" role="img" aria-label={emojiName(r.emoji)}>
                {r.emoji}
              </span>
            </>
          );
          return (
            <li key={`${r.emoji}:${r.userId}`}>
              {me && canAct ? (
                // button-shape: exempt -- a full-width person row, WhatsApp's "Click to remove"
                <button
                  type="button"
                  onClick={() => onRemove(r.emoji)}
                  className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none"
                >
                  {body}
                </button>
              ) : (
                <div className="flex items-center gap-3 px-4 py-2">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
