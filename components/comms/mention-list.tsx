"use client";

import { useEffect, useRef } from "react";
import type { CommMember } from "@/lib/comms/types";
import { cn } from "@/lib/utils";

/**
 * THE @ LIST, EVERY MEMBER, SCROLLED (user 2026-11-21, artifact "Pulse – @ shows
 * every member": "neriya members iruntha channel la ellarum view aaganum, scroll
 * panni pakkaramari"). It used to stop at six names, so in a channel of forty the
 * only way to reach the seventh was to type enough of the name to narrow it —
 * the very typing the list exists to save. Now "@" alone lists every member who
 * can be mentioned, in a box that scrolls, and typing still narrows it.
 *
 * One list for both boxes — the message box (composer.tsx) and editing a sent
 * message (message-item.tsx) — so the two can never disagree on who is offered.
 */

const mentionName = (m: CommMember) => (m.full_name ?? "").trim().toLowerCase();

/**
 * Who "@query" offers: active, mentionable, not me; no cap. ALWAYS A TO Z (user
 * 2026-11-23, artifact "Pulse Mention Order", option A: "channel la @ mention
 * pandra place albhatical aa venum"). Typing only narrows the list; finding the
 * closest name is the highlight's job (`mentionBest`), never the order's.
 */
export function mentionCandidates(members: CommMember[], query: string, meId?: string): CommMember[] {
  const q = query.toLowerCase();
  return members
    .filter((m) => !m.removed_at && m.mentionable !== false && m.user_id !== meId && mentionName(m).includes(q))
    .map((m) => ({ m, name: mentionName(m) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .map((x) => x.m);
}

/**
 * The row Enter should pick: the first name starting with the query, else the
 * first with a later word starting with it, else the top. Without this an A-to-Z
 * list makes "@s" + Enter tag whoever merely contains an "s".
 */
export function mentionBest(candidates: CommMember[], query: string): number {
  const q = query.toLowerCase();
  const start = candidates.findIndex((m) => mentionName(m).startsWith(q));
  if (start >= 0) return start;
  return Math.max(0, candidates.findIndex((m) => mentionName(m).split(/\s+/).some((w) => w.startsWith(q))));
}

export function MentionList({
  candidates,
  hi,
  onPick,
  className,
}: {
  candidates: CommMember[];
  /** The highlighted row (↑ ↓); kept in view as it moves. */
  hi: number;
  onPick: (m: CommMember) => void;
  /** Where it hangs (each box positions it over itself). */
  className?: string;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  // The highlight can now open mid-list. Only THIS box scrolls: scrollIntoView
  // would also move the chat behind it, which is what shakes a page on iPhone.
  const count = candidates.length;
  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-i="${hi}"]`);
    if (!list || !row) return;
    const box = list.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    if (at.top < box.top) list.scrollTop -= box.top - at.top;
    else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom;
  }, [hi, count]);

  return (
    <div className={cn("w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-border bg-surface shadow-lg", className)}>
      <p className="border-b border-border px-3 py-1.5 text-[11px] text-muted-foreground">
        {candidates.length} {candidates.length === 1 ? "member" : "members"}
      </p>
      <ul
        ref={listRef}
        role="listbox"
        aria-label="Mention someone"
        className="max-h-64 overflow-y-auto overscroll-contain"
      >
        {candidates.map((m, i) => (
          <li
            key={m.user_id}
            data-i={i}
            role="option"
            aria-selected={i === hi}
            // mousedown, not click: the box keeps focus and the caret stays put.
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(m);
            }}
            className={cn(
              "cursor-pointer px-3 py-2 text-sm max-md:py-3",
              i === hi ? "bg-primary-soft text-primary" : "text-foreground hover:bg-surface-muted",
            )}
          >
            @{m.full_name ?? "someone"}
          </li>
        ))}
      </ul>
    </div>
  );
}
