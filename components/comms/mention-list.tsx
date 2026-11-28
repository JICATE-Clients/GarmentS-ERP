"use client";

import { Fragment, useEffect, useRef, useState, type CSSProperties } from "react";
import { loadFrequentMentions } from "@/lib/comms/actions";
import { Face } from "./person-photo";
import { usePresence } from "./presence";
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

/** How many people "You mention often" holds at most. */
const OFTEN_MAX = 5;
const OFTEN_TTL_MS = 5 * 60 * 1000;
const NO_OFTEN: string[] = [];
const oftenCache = new Map<string, { ids: string[]; at: number }>();

/**
 * Who I mention most in this chat, loaded when the box opens so the list does not
 * reorder under the operator's finger. Kept five minutes per chat.
 */
export function useFrequentMentions(conversationId: string): string[] {
  const [loaded, setLoaded] = useState<{ conversationId: string; ids: string[] } | null>(null);
  useEffect(() => {
    let live = true;
    const hit = oftenCache.get(conversationId);
    const ids =
      hit && Date.now() - hit.at < OFTEN_TTL_MS
        ? Promise.resolve(hit.ids)
        : loadFrequentMentions(conversationId).then((fresh) => {
            oftenCache.set(conversationId, { ids: fresh, at: Date.now() });
            return fresh;
          });
    ids.then(
      (next) => {
        if (live) setLoaded({ conversationId, ids: next });
      },
      () => undefined, // The list simply stays A to Z.
    );
    return () => {
      live = false;
    };
  }, [conversationId]);
  return loaded?.conversationId === conversationId ? loaded.ids : NO_OFTEN;
}

/**
 * Who "@query" offers: active, mentionable, not me; no cap. A TO Z (user
 * 2026-11-23, artifact "Pulse Mention Order", option A: "channel la @ mention
 * pandra place albhatical aa venum"). Typing only narrows the list; finding the
 * closest name is the highlight's job (`mentionBest`), never the order's.
 *
 * A bare "@" puts the people I mention most on top, up to five, and the rest stay
 * A to Z (user 2026-11-23, artifact "Pulse: Most Mentioned First", option C).
 */
export function mentionCandidates(
  members: CommMember[],
  query: string,
  meId?: string,
  frequent: string[] = NO_OFTEN,
): CommMember[] {
  const q = query.toLowerCase();
  const az = members
    .filter((m) => !m.removed_at && m.mentionable !== false && m.user_id !== meId && mentionName(m).includes(q))
    .map((m) => ({ m, name: mentionName(m) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .map((x) => x.m);
  if (q || frequent.length === 0) return az;
  const rank = new Map(frequent.map((id, i) => [id, i]));
  const top = az
    .filter((m) => rank.has(m.user_id))
    .sort((a, b) => rank.get(a.user_id)! - rank.get(b.user_id)!)
    .slice(0, OFTEN_MAX);
  const onTop = new Set(top.map((m) => m.user_id));
  return [...top, ...az.filter((m) => !onTop.has(m.user_id))];
}

/** How many leading rows of `mentionCandidates` are "You mention often". */
export function mentionOftenCount(candidates: CommMember[], query: string, frequent: string[]): number {
  if (query) return 0;
  const often = new Set(frequent);
  return Math.min(OFTEN_MAX, candidates.filter((m) => often.has(m.user_id)).length);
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

/**
 * WHERE THE LIST HANGS: JUST ABOVE THE "@" JUST TYPED, AS SLACK DOES (user
 * 2026-11-28, three screenshots of Slack's box). It used to be pinned to the
 * box's top-left corner, so an @ at the end of a long line opened a list half a
 * screen away ("entha place la vachi @ pottalum anga pakkathala members lam
 * varanam"). Slack's own picture settles the height: the list's foot rests on the
 * top of the @'s line, over the lines above it, never over the line being typed.
 *
 * `caret` is the "@" in viewport pixels; the result is relative to `host`, the
 * positioned box the list renders in. Below the line only when the list would
 * run off the top of the window. Clamped so it never leaves the box sideways.
 */
export type MentionAt = { left: number; top?: number; bottom?: number };
// COMPACT, SLACK'S SIZE (user 2026-11-28, screenshot 144535, artifact "Compact
// Mention List", option A): 280px wide, 28px rows, 20px faces, a one-line key
// hint. It was 352px with 40px rows, and four people covered the message being
// typed. A phone keeps 40px rows and 28px faces — those are finger targets.
const LIST_W = 280; // w-[17.5rem]
const LIST_H = 316; // rows (max-h-72) + the key-hint footer
export function mentionAnchor(
  caret: { left: number; top: number; bottom: number },
  host: HTMLElement,
  /** The highest the list may reach, in viewport pixels — a scrolling chat's own
   *  top, so the list never slides under its header. Default: the window's top. */
  ceiling = 0,
): MentionAt {
  const box = host.getBoundingClientRect();
  const width = Math.min(LIST_W, window.innerWidth - 32);
  const left = Math.max(8, Math.min(caret.left - box.left, box.width - width - 8));
  if (caret.top - LIST_H < ceiling + 8) return { left, top: caret.bottom - box.top + 4 };
  return { left, bottom: box.bottom - caret.top + 4 };
}

/** The textarea styles that decide where a character lands. */
const MIRRORED = [
  "boxSizing", "width", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "fontFamily", "fontSize", "fontWeight", "fontStyle", "fontVariant", "lineHeight",
  "letterSpacing", "wordSpacing", "textTransform", "textIndent", "tabSize", "direction",
] as const;

/**
 * Where character `pos` of a <textarea> sits on screen (viewport pixels). A
 * textarea has no API for this, so the text up to `pos` is laid out in an
 * invisible copy of the box with the same width, font and wrapping, and the spot
 * is read off a marker at its end — the usual "mirror" technique. Used by the
 * edit box (message-item.tsx), whose list must open beside its "@" too
 * (user 2026-11-28, artifact "Pulse Edit @ Placement", option A).
 */
export function textareaCaret(el: HTMLTextAreaElement, pos: number): { left: number; top: number; bottom: number } {
  const css = getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  const mirror = document.createElement("div");
  for (const k of MIRRORED) mirror.style[k] = css[k];
  Object.assign(mirror.style, {
    position: "fixed",
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    visibility: "hidden",
    overflow: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    pointerEvents: "none",
  });
  mirror.textContent = el.value.slice(0, pos);
  const mark = document.createElement("span");
  mark.textContent = el.value.slice(pos, pos + 1) || String.fromCharCode(0x200b); // zero-width: a spot to measure at the very end
  mirror.appendChild(mark);
  document.body.appendChild(mirror);
  const at = mark.getBoundingClientRect();
  document.body.removeChild(mirror);
  const lineH = parseFloat(css.lineHeight) || at.height;
  const top = at.top - el.scrollTop;
  return { left: at.left - el.scrollLeft, top, bottom: top + lineH };
}

const ROLE_WORD: Partial<Record<CommMember["role"], string>> = { owner: "Owner", admin: "Moderator" };

/** One person, drawn as Slack draws them: face, name, a green dot while online. */
function MentionRow({ m, lit }: { m: CommMember; lit: boolean }) {
  const online = usePresence(m.user_id) === "online";
  const role = ROLE_WORD[m.role];
  return (
    <>
      <span
        className={cn(
          "flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-[4px] text-[9px] font-semibold max-md:h-7 max-md:w-7 max-md:rounded-md max-md:text-[11px]",
          lit ? "bg-primary-foreground/20 text-primary-foreground" : "bg-primary-soft text-primary",
        )}
        aria-hidden
      >
        <Face userId={m.user_id} name={m.full_name} />
      </span>
      <span className="min-w-0 truncate font-semibold">{m.full_name ?? "someone"}</span>
      {online && (
        <span
          className={cn("h-2 w-2 shrink-0 rounded-full", lit ? "bg-primary-foreground" : "bg-[#1e8e3e] dark:bg-[#4cc274]")}
          role="img"
          aria-label="Online"
        />
      )}
      {role && <span className={cn("shrink-0 text-[12px]", lit ? "text-primary-foreground/80" : "text-muted-foreground")}>{role}</span>}
    </>
  );
}

export function MentionList({
  candidates,
  hi,
  onPick,
  className,
  style,
  oftenCount = 0,
}: {
  candidates: CommMember[];
  /** The first this-many rows sit under "You mention often". */
  oftenCount?: number;
  /** The highlighted row (↑ ↓); kept in view as it moves. */
  hi: number;
  onPick: (m: CommMember) => void;
  /** Where it hangs (each box positions it over itself). */
  className?: string;
  /** Beside the "@" (`mentionAnchor`), when the box knows where that is. */
  style?: CSSProperties;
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
    <div
      style={style}
      className={cn(
        "w-[17.5rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-border bg-surface shadow-xl",
        className,
      )}
    >
      <ul
        ref={listRef}
        role="listbox"
        aria-label="Mention someone"
        className="max-h-72 overflow-y-auto overscroll-contain py-1"
      >
        {candidates.map((m, i) => (
          <Fragment key={m.user_id}>
            {oftenCount > 0 && (i === 0 || i === oftenCount) && (
              <li role="presentation" className="px-2.5 pb-px pt-1 text-[11px] font-semibold text-muted-foreground">
                {i === 0 ? "You mention often" : "All members"}
              </li>
            )}
            <li
              data-i={i}
              role="option"
              aria-selected={i === hi}
              // mousedown, not click: the box keeps focus and the caret stays put.
              onMouseDown={(e) => {
                e.preventDefault();
                onPick(m);
              }}
              className={cn(
                "flex h-7 cursor-pointer items-center gap-2 px-2.5 text-[13.5px] max-md:h-10 max-md:text-sm",
                i === hi ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-surface-muted",
              )}
            >
              <MentionRow m={m} lit={i === hi} />
            </li>
          </Fragment>
        ))}
      </ul>
      {/* Slack's key line. A phone has no arrows or Esc, so it shows the count only. */}
      <p className="flex items-center gap-2 border-t border-border bg-surface-muted px-2.5 py-1 text-[11px] text-muted-foreground">
        <span className="max-md:hidden" title="↑↓ to navigate · ↵ to select · esc to dismiss">
          <b className="font-semibold text-foreground">↑↓</b> <b className="font-semibold text-foreground">↵</b>{" "}
          <b className="font-semibold text-foreground">esc</b>
        </span>
        <span className="ml-auto">
          {candidates.length} {candidates.length === 1 ? "member" : "members"}
        </span>
      </p>
    </div>
  );
}
