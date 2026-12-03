"use client";

import { Check, CheckCheck, CircleAlert, Clock, Reply } from "lucide-react";
import { Button } from "@/components/ui/button";
import { discardMessage, retryMessage, type OutboxMessage, type OutboxStatus } from "@/lib/comms/outbox";
import { cn } from "@/lib/utils";
import { MessageBody } from "./message-body";

/*
 * SENT OR STILL PENDING, IN A WORD (user 2026-12-03, artifact "Pulse — message
 * sent or pending", "apply this to the app"). An icon AND a word on every message
 * the viewer sent, so nobody reads a tick. It brings back the status that the bare
 * ticks lost on 2026-11-14.
 */
const LOOK = {
  waiting: { word: "Pending", icon: Clock, ink: "text-warning" },
  sending: { word: "Sending…", icon: Clock, ink: "text-warning" },
  sent: { word: "Sent", icon: Check, ink: "text-muted-foreground" },
  seen: { word: "Seen", icon: CheckCheck, ink: "text-primary" },
  failed: { word: "Not sent", icon: CircleAlert, ink: "text-danger" },
} as const;

export function MessageStatus({ status, className }: { status: OutboxStatus | "seen"; className?: string }) {
  const { word, icon: Icon, ink } = LOOK[status];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-semibold leading-4", ink, className)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {word}
    </span>
  );
}

/** A message the server has not confirmed, under the chat's own rows and lined up with them. */
export function PendingRow({ message: p, names, meId }: { message: OutboxMessage; names: Map<string, string | null>; meId: string }) {
  return (
    <div className="flex gap-2.5 px-3 py-0.5">
      <div className="w-[34px] shrink-0 max-md:w-9" />
      <div
        className={cn(
          // An outline takes no room, so the text does not move when it is sent.
          "-mx-1.5 min-w-0 flex-1 rounded-md px-1.5 outline-2 -outline-offset-1",
          p.status === "waiting" && "bg-warning-soft outline-dashed outline-warning",
          // A normal send is over in under a second: the yellow waits, so it never flashes.
          p.status === "sending" &&
            "bg-warning-soft outline-dashed outline-warning transition-colors delay-1000 duration-200 starting:bg-transparent starting:outline-transparent",
          p.status === "failed" && "bg-danger-soft py-1 outline-solid outline-danger",
          p.status === "sent" && "outline-none",
        )}
      >
        {p.quote && (
          <p className="mb-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
            <Reply className="h-3 w-3" aria-hidden /> Replying to {p.quote.author_id === meId ? "yourself" : (p.quote.author_name ?? "Former user")}
          </p>
        )}
        <div className="flex gap-2.5">
          <div className="min-w-0 flex-1">
            {p.body && <MessageBody body={p.body} names={names} meId={meId} />}
            {p.attachments.length > 0 && (
              <p className="break-words text-xs text-muted-foreground">{p.attachments.map((a) => a.file_name).join(", ")}</p>
            )}
          </div>
          <MessageStatus status={p.status} className="self-end pb-0.5" />
        </div>
        {p.status === "failed" && (
          <div className="mt-1 flex flex-wrap items-center gap-2" role="alert">
            <span className="min-w-0 flex-1 text-xs text-danger">{p.error}</span>
            <Button variant="danger" size="sm" onClick={() => retryMessage(p.client_id)}>
              Try again
            </Button>
            <Button variant="outline" size="sm" onClick={() => discardMessage(p.client_id)}>
              Discard
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
