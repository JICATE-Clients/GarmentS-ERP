import type { QueryClient } from "@tanstack/react-query";
import type { ChannelAbilities } from "@/lib/comms/channels";
import type { CommMessage, ConversationDetail, MessagePage } from "@/lib/comms/types";

/**
 * EVERY OPENED CHAT, KEPT IN MEMORY (2026-11-28, "make Pulse feel as instant as
 * Slack"). A chat opened once in this tab is held in the app's one TanStack
 * `QueryClient` (app/providers.tsx) — the conversation, what the caller may do in
 * it, and the messages loaded so far with their "load older" cursor — so going
 * back to it draws at once from memory (`loading.tsx` beside the chat page) while
 * the server page fetches the fresh latest page behind it.
 *
 * ## WHAT IS CACHED IS ALWAYS ONE UNBROKEN RUN, NEWEST FIRST
 *
 * The view only ever adds OLDER pages to the latest one ("load older", jump to a
 * message, jump to a date all walk back from the newest), so what is held is the
 * latest page plus a contiguous run before it. `freshen` relies on that: the
 * server's latest page replaces the newest window outright (a message deleted or
 * edited there is answered by the server, never kept from memory), and only
 * messages OLDER than that window are carried over from the cache.
 *
 * ## IN THIS TAB ONLY, AND ONLY WHAT THE SERVER ALREADY SENT HERE
 *
 * Nothing new is fetched to fill it and nothing is persisted: it lives in this
 * tab's memory and ends with it. Every message in it was already sent to this
 * browser for this person under RLS. A chat left untouched is dropped after the
 * query client's garbage-collection time (TanStack's default, five minutes).
 */

export type CachedChat = {
  conversation: ConversationDetail;
  meId: string;
  abilities: ChannelAbilities | null;
  messages: CommMessage[];
  cursor: string | null;
};

const chatKey = (conversationId: string) => ["pulse", "chat", conversationId] as const;

export function readChat(qc: QueryClient, conversationId: string): CachedChat | null {
  return qc.getQueryData<CachedChat>(chatKey(conversationId)) ?? null;
}

export function writeChat(qc: QueryClient, conversationId: string, chat: CachedChat): void {
  qc.setQueryData<CachedChat>(chatKey(conversationId), chat);
}

const byTime = (x: CommMessage, y: CommMessage) =>
  x.created_at === y.created_at ? (x.id < y.id ? -1 : 1) : x.created_at < y.created_at ? -1 : 1;

/**
 * The server's latest page, with the cache's OLDER history kept behind it.
 * The newest window is the server's alone; the cursor stays the cache's only when
 * the cache really reaches further back than the server page does.
 */
export function freshen(cached: CachedChat | null, page: MessagePage): { messages: CommMessage[]; cursor: string | null } {
  if (!cached || cached.messages.length === 0) return { messages: page.messages, cursor: page.next_cursor };
  const fresh = [...page.messages].sort(byTime);
  const oldestFresh = fresh[0];
  // An empty latest page means the chat is empty now (cleared or every message gone).
  if (!oldestFresh) return { messages: page.messages, cursor: page.next_cursor };
  const older = cached.messages.filter((m) => byTime(m, oldestFresh) < 0);
  // Only when the server page has older history at all can the cache hold any of it.
  if (!page.next_cursor || older.length === 0) return { messages: fresh, cursor: page.next_cursor };
  return { messages: [...older, ...fresh], cursor: cached.cursor };
}
