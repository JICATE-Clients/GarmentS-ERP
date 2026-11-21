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

/** Who "@query" offers: active, mentionable, not me; best match first, no cap. */
export function mentionCandidates(members: CommMember[], query: string, meId?: string): CommMember[] {
  const q = query.toLowerCase();
  // 0 = the name starts with it, 1 = a later word does, 2 = anywhere inside.
  const rank = (name: string) => (name.startsWith(q) ? 0 : name.split(/\s+/).some((w) => w.startsWith(q)) ? 1 : 2);
  return members
    .filter((m) => !m.removed_at && m.mentionable !== false && m.user_id !== meId && (m.full_name ?? "").toLowerCase().includes(q))
    .map((m) => ({ m, name: (m.full_name ?? "").toLowerCase() }))
    .sort((a, b) => (q ? rank(a.name) - rank(b.name) : 0) || a.name.localeCompare(b.name))
    .map((x) => x.m);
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
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hi]);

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
