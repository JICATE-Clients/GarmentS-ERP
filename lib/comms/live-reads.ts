import type { ChannelAbilities } from "./channels";
import type { CommMessage, ConversationDetail, ConversationSummary, MessagePage } from "./types";

/**
 * Pulse's reads over `/api/comms/live` instead of server actions, so they run
 * in parallel rather than in Next's one-at-a-time action queue (see the
 * route). Same names and answers as the actions they replace in actions.ts.
 */
type Fail = { ok: false; error: string };

async function read<T>(params: Record<string, string>, error: string): Promise<T | Fail> {
  try {
    const res = await fetch(`/api/comms/live?${new URLSearchParams(params)}`, { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) return { ok: false, error };
    return (await res.json()) as T | Fail;
  } catch {
    return { ok: false, error };
  }
}

export function loadMyChats() {
  return read<{ ok: true; chats: ConversationSummary[] }>({ op: "chats" }, "The chat list could not be loaded.");
}

export function loadMessages(conversationId: string, before: string | null) {
  const p: Record<string, string> = { op: "messages", c: conversationId };
  if (before) p.before = before;
  return read<{ ok: true; page: MessagePage }>(p, "Older messages could not be loaded. Try again.");
}

export function loadMessagesById(conversationId: string, ids: string[]) {
  return read<{ ok: true; messages: CommMessage[] }>(
    { op: "byId", c: conversationId, ids: ids.slice(0, 100).join(",") },
    "Messages could not be refreshed.",
  );
}

/** One chat ready to draw — the conversation, its latest page, the caller's channel
 *  abilities and their id (the chat page's own reads). For the in-memory chat cache. */
export function loadChatOpen(conversationId: string) {
  return read<{ ok: true; conversation: ConversationDetail; page: MessagePage; abilities: ChannelAbilities | null; meId: string }>(
    { op: "open", c: conversationId },
    "The chat could not be loaded.",
  );
}
