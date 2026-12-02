"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ArrowLeft, CheckCheck, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Truncated } from "@/components/ui/truncated";
import { markRead } from "@/lib/comms/actions";
import { chatIsMuted, type ConversationSummary } from "@/lib/comms/types";
import { fmtDate } from "@/lib/format";
import { nameCase } from "@/lib/comms/name-case";
import { useLiveChats } from "./live-chats";
import { cn } from "@/lib/utils";
import { ChatAvatar, preview } from "./conversation-list";
import { clockTime } from "./message-body";

/**
 * PULSE ▸ HOME (user 2026-11-05, artifact "Pulse – Home by default": "default
 * a home irukkanum, mail chat mari"). What /comms shows beside the chat list:
 * one card per chat, newest activity first — avatar, name, kind, time, and the
 * latest message as "Name: text". Unread chats are bold with a dot, and the
 * Unread envelope narrows the feed to them. A card opens its chat.
 *
 * The artifact's Threads chip was dropped at the user's request ("remove
 * threds"). Everything here comes from the conversation read the list already
 * makes (`listMyConversations`); nothing new is fetched.
 *
 * UNREAD CHATS ONLY (user 2026-11-20, artifact "Pulse Home – Unread rows":
 * "intha mari structure la venum but unread msg only"). The same rows, but a
 * chat already read — or muted, or archived — is not on Home at all; the full
 * list stays in the chat list beside it. This replaces the 2026-11-06 "Unread
 * only" envelope, which had nothing left to switch. Each row adds its unread
 * count, and an @ badge when the caller was mentioned. Opening a chat marks
 * it read and the shell's refresh takes the row off.
 */
export function HomeFeed({ conversations }: { conversations: ConversationSummary[] }) {
  const router = useRouter();
  const [now] = useState(() => Date.now());
  // Chats marked read from here, keyed to the activity they were read at: the
  // rows leave at once, and one comes back if a newer message lands after it.
  const [cleared, setCleared] = useState<Record<string, string | null>>({});
  const [busy, startBusy] = useTransition();
  // The shell's live list (components/comms/live-chats.tsx): a new message
  // reaches this feed without re-rendering the route. The page's read is the
  // first frame, and the fallback outside the shell.
  const live = useLiveChats();

  const all = (live ?? conversations)
    .filter((c) => !c.archived && c.last_message_at)
    .sort((a, b) => (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""));
  const unread = (c: ConversationSummary) => !chatIsMuted(c) && c.unread_count > 0;
  const isCleared = (c: ConversationSummary) => c.id in cleared && (c.last_message_at ?? "") <= (cleared[c.id] ?? "");
  const shown = all.filter((c) => unread(c) && !isCleared(c));

  function markAllRead() {
    setCleared((m) => ({ ...m, ...Object.fromEntries(shown.map((c) => [c.id, c.last_message_at])) }));
    startBusy(async () => {
      await Promise.all(shown.map((c) => markRead(c.id)));
      router.refresh();
    });
  }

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
    if (days < 7) return d.toLocaleDateString("en-IN", { weekday: "long" });
    return fmtDate(iso);
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-labelledby="pulse-home-title">
      <header className="flex items-center gap-3 px-5 pb-2 pt-4">
        {/* Phone only: Home opens from Shortcuts, so ← goes back to the chat
            list (comms-shell.tsx, "THE LIST FIRST"). Wide, the list is beside it. */}
        <Link
          href="/comms"
          className="-ml-2.5 rounded-md p-2.5 text-muted-foreground hover:bg-surface-muted @3xl/comms:hidden"
          aria-label="Back to chats"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden />
        </Link>
        <h1 id="pulse-home-title" className="flex-1 text-xl font-semibold text-heading">
          Home
        </h1>
        {shown.length > 1 && (
          <Button variant="outline" disabled={busy} onClick={markAllRead}>
            <CheckCheck aria-hidden /> Mark all read
          </Button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {shown.length === 0 ? (
          <div className="mx-4 my-12 flex flex-col items-center gap-2 text-center">
            <span aria-hidden className="flex h-[52px] w-[52px] items-center justify-center rounded-2xl bg-primary-soft text-primary">
              <MessageCircle className="h-6 w-6" />
            </span>
            <p className="text-[15px] font-bold text-foreground">You are all caught up</p>
            <p className="text-[13px] text-muted-foreground">New messages will show up here.</p>
          </div>
        ) : (
          <ul>
            {shown.map((c) => {
              const u = unread(c);
              const name = c.kind === "direct" ? nameCase(c.title) : c.title.replace(/^#/, "");
              const kind = c.is_announcement ? "Announcements" : c.kind === "channel" ? "Channel" : c.kind === "group" ? "Group" : null;
              return (
                <li key={c.id} className="border-b border-border last:border-b-0">
                  <Link
                    href={`/comms/c/${c.id}`}
                    aria-label={`${name}${u ? `, ${c.unread_count} unread` : ""}`}
                    className="flex gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChatAvatar c={c} size="lg" />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-baseline gap-2">
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          <Truncated
                            text={name}
                            className={cn("min-w-0 text-[15px] leading-5", u ? "font-bold text-heading" : "font-normal text-foreground")}
                          />
                          {kind && (
                            <span
                              className={cn(
                                "shrink-0 rounded px-1.5 text-[10px] font-extrabold",
                                kind === "Group" ? "bg-[color-mix(in_srgb,#6c5ce7_14%,var(--surface))] text-[#5b4bd6] dark:text-[#b4a9ff]" : "bg-primary-soft text-primary",
                              )}
                            >
                              {kind}
                            </span>
                          )}
                        </span>
                        <span className={cn("flex shrink-0 items-center gap-1.5 text-[12px] tabular-nums", u ? "font-bold text-heading" : "text-muted-foreground")}>
                          {when(c.last_message_at)}
                          {u && <span aria-hidden className="h-2 w-2 rounded-full bg-primary" />}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        <Truncated
                          text={preview(c)}
                          className={cn("min-w-0 flex-1 text-[14px] leading-5", c.last_deleted ? "italic text-muted-foreground" : u ? "font-semibold text-foreground" : "text-foreground/80")}
                        />
                        {c.mention_count > 0 && (
                          <span aria-hidden className="shrink-0 rounded-full bg-danger-solid px-1.5 text-[11px] font-bold leading-[18px] text-white">
                            @
                          </span>
                        )}
                        {u && (
                          <span aria-hidden className="shrink-0 rounded-full bg-primary px-1.5 text-[11px] font-bold leading-[18px] tabular-nums text-primary-foreground">
                            {c.unread_count > 99 ? "99+" : c.unread_count}
                          </span>
                        )}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
