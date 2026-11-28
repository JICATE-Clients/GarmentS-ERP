"use client";

import { useParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { ConversationView } from "@/components/comms/conversation-view";
import { readChat } from "@/lib/comms/chat-cache";

/**
 * SWITCHING TO A CHAT ALREADY OPENED IN THIS TAB DRAWS AT ONCE (2026-11-28, "make
 * Pulse feel as instant as Slack"). Next shows this file the moment a chat link is
 * followed, while the server page reads the conversation and its latest messages.
 * A chat held in memory (lib/comms/chat-cache.ts) is drawn here as the real view —
 * its messages, its history, its typing box — and the server page replaces it when
 * it lands, starting from the same memory with the fresh latest page laid over it,
 * so nothing jumps. Text typed in between is kept: the box writes its draft on every
 * keystroke (lib/comms/drafts.ts) and the next view opens with it.
 *
 * A chat not opened yet in this tab shows the skeleton, as before.
 */
export default function ConversationLoading() {
  const params = useParams<{ id: string }>();
  const qc = useQueryClient();
  const cached = params?.id ? readChat(qc, params.id) : null;
  if (cached) {
    return (
      <ConversationView
        key={params.id}
        conversation={cached.conversation}
        initialPage={{ messages: cached.messages, next_cursor: cached.cursor }}
        meId={cached.meId}
        abilities={cached.abilities}
      />
    );
  }
  return (
    <div className="flex flex-1 flex-col gap-4 p-4" aria-busy="true" aria-label="Loading conversation">
      <Skeleton className="h-6 w-48" />
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="h-8 w-8 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}
