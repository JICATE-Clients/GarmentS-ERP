"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowLeft, MessageSquarePlus, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Truncated } from "@/components/ui/truncated";
import { fmtDate } from "@/lib/format";
import { nameCase } from "@/lib/comms/name-case";
import { chatIsMuted, type ConversationSummary } from "@/lib/comms/types";
import { cn } from "@/lib/utils";
import { ChatAvatar, preview } from "./conversation-list";
import { clockTime } from "./message-body";

/**
 * Pulse ▸ DMs (user 2026-11-28, artifact "Pulse DMs and Search", option A).
 * Slack's DMs tab: every one-to-one chat, newest first — face with its online
 * dot, the name, the last line and the time; bold with a count while unread.
 * "Find a DM" narrows by name; ✎ starts a new one (the same ?new=1 the list's +
 * uses, which the Pulse shell turns into the New message sheet).
 */
export function DmsView({ dms }: { dms: ConversationSummary[] }) {
  const [q, setQ] = useState("");
  const [now] = useState(() => Date.now());
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? dms.filter((c) => c.title.toLowerCase().includes(t)) : dms;
  }, [dms, q]);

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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Link
          href="/comms"
          className="rounded-md p-2.5 text-muted-foreground hover:bg-surface-muted @3xl/comms:hidden [@media(hover:hover)]:p-1.5"
          aria-label="Back to conversations"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h1 className="flex-1 text-base font-bold text-heading">DMs</h1>
        <Link
          href="/comms/dms?new=1"
          className="rounded-md p-2.5 text-muted-foreground hover:bg-surface-muted hover:text-foreground [@media(hover:hover)]:p-1.5"
          aria-label="New message"
          title="New message"
        >
          <MessageSquarePlus className="h-5 w-5" />
        </Link>
      </header>

      <div className="border-b border-border p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          {/* caps-input: exempt -- a search box; the query is not a stored value */}
          <Input
            type="search"
            uppercase={false}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a DM"
            aria-label="Find a DM"
            maxLength={80}
            className="pl-9"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {dms.length === 0 ? (
          <div className="mx-4 my-10 space-y-2 text-center text-sm text-muted-foreground">
            <p className="font-semibold text-foreground">No direct messages yet</p>
            <p>Start one with the ✎ button above.</p>
          </div>
        ) : shown.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">No DM matches “{q.trim()}”.</p>
        ) : (
          <ul aria-label="Direct messages">
            {shown.map((c) => {
              const unread = chatIsMuted(c) ? 0 : c.unread_count;
              const name = nameCase(c.title);
              return (
                <li key={c.id}>
                  <Link
                    href={`/comms/c/${c.id}`}
                    aria-label={`${name}${unread ? `, ${unread} unread` : ""}`}
                    className={cn(
                      "flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      chatIsMuted(c) && "opacity-60",
                    )}
                  >
                    <ChatAvatar c={c} size="sm" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex items-baseline gap-2">
                        <Truncated text={name} className={cn("min-w-0 flex-1 text-[15px]", unread > 0 ? "font-extrabold text-heading" : "font-semibold text-foreground")} />
                        <span className={cn("shrink-0 text-xs tabular-nums", unread > 0 ? "font-bold text-primary" : "text-muted-foreground")}>
                          {when(c.last_message_at)}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        <Truncated text={preview(c)} className={cn("min-w-0 flex-1 text-[13px]", unread > 0 ? "text-foreground" : "text-muted-foreground")} />
                        {unread > 0 && (
                          <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-extrabold tabular-nums text-primary-foreground" aria-hidden>
                            {unread > 99 ? "99+" : unread}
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
    </div>
  );
}
