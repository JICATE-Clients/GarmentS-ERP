import type { ConversationSummary } from "./types";
import { mentionIds, previewText } from "./format";

/**
 * THE CHAT LIST, PATCHED FROM THE MESSAGE ITSELF (2026-11-30, "Pulse speed").
 *
 * Every message anyone sent used to re-read the WHOLE chat list (and, on Pulse's
 * other pages, re-render the whole route) in every open Pulse tab. A new message
 * changes one row, and the Realtime INSERT already carries everything that row
 * needs — so the row is changed in the browser and nothing is fetched.
 *
 * The rules are the database's, not a guess. `comm_my_conversations` (0764)
 * counts unread as: top-level, not deleted, written by someone else, newer than
 * the caller's read marker — so a new top-level message from someone else is
 * exactly +1. A mention is a `<@id>` token for a member other than the author
 * (`comm_parse_mentions`, 0750), on ANY message, thread replies included. Only a
 * top-level send moves `last_message_at` (0761), so a thread reply never moves a row.
 *
 * WHEN IT CANNOT BE EXACT IT SAYS SO — `null` means "re-read the list": a chat
 * not in the list (new, or one deleted-for-me that someone wrote in again), a
 * system or bot note (some of those never move `last_message_at`), a message
 * with no text (a file-only post: the preview depends on its attachments), or a
 * name the preview needs that the list does not hold.
 */

export type IncomingMessage = {
  id?: unknown;
  conversation_id?: unknown;
  author_id?: unknown;
  parent_id?: unknown;
  kind?: unknown;
  body?: unknown;
  created_at?: unknown;
  deleted_at?: unknown;
};

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** Does this message @mention `me`? Exactly the server's test, minus membership
 *  (the caller is a member of every chat in their own list). */
export function mentionsUser(row: IncomingMessage, me: string): boolean {
  const body = str(row.body);
  if (!body || str(row.author_id) === me) return false;
  const lower = me.toLowerCase();
  return mentionIds(body).some((id) => id.toLowerCase() === lower);
}

/** Every name the list already knows: the last authors, and the other person of
 *  each direct chat. What a preview may print without asking the server. */
export function knownNames(chats: readonly ConversationSummary[]): Map<string, string | null> {
  const names = new Map<string, string | null>();
  for (const c of chats) {
    if (c.kind === "direct" && c.other_user_id && c.title) names.set(c.other_user_id, c.title);
    if (c.last_author_id && c.last_author_name && c.last_author_name !== "You") names.set(c.last_author_id, c.last_author_name);
  }
  return names;
}

const sortKey = (c: ConversationSummary) => Date.parse(c.last_message_at ?? c.created_at) || 0;

/**
 * `names` must hold the caller's own name too (under `me`): a preview that
 * @mentions the reader prints it, as the server's does.
 *
 * The list with this message applied, the SAME array when the message changes
 * nothing on it (so nothing re-renders), or null when only a re-read is exact.
 *
 * `openId`: the chat on screen while the tab is visible. Its counts are not
 * raised — the open chat marks itself read at once, and the read marker that
 * follows would only take the number straight back off.
 */
export function patchChatList(
  chats: readonly ConversationSummary[],
  row: IncomingMessage,
  me: string,
  names: Map<string, string | null>,
  openId: string | null,
): ConversationSummary[] | null {
  const conversationId = str(row.conversation_id);
  const createdAt = str(row.created_at);
  if (!conversationId || !createdAt || !str(row.id)) return null;
  if (row.deleted_at) return null;
  const at = chats.findIndex((c) => c.id === conversationId);
  if (at < 0) return null;
  const chat = chats[at];
  const author = str(row.author_id);
  const fromOther = author !== me;
  const counts = openId !== conversationId;
  const mention = counts && mentionsUser(row, me) ? 1 : 0;

  // A thread reply: no preview, no order, no unread change — only a mention counts.
  if (str(row.parent_id)) {
    if (!mention) return chats as ConversationSummary[];
    const next = chats.slice();
    next[at] = { ...chat, mention_count: chat.mention_count + mention };
    return next;
  }

  if (row.kind !== "message") return null;
  const body = str(row.body);
  if (!body) return null;
  if (fromOther && (!author || !names.get(author))) return null;
  // Every @name the preview prints must be known (the caller puts its own name in).
  if (mentionIds(body).some((id) => !names.get(id))) return null;
  const preview = previewText(body, names);

  const patched: ConversationSummary = {
    ...chat,
    last_message_at: createdAt,
    last_body: preview || null,
    last_author_id: author,
    last_author_name: fromOther ? (names.get(author!) ?? null) : "You",
    last_deleted: false,
    // Attachments are written after the message row, so a message with text may
    // still carry a file; the next re-read (at most a settle period away) says so.
    last_has_file: false,
    unread_count: chat.unread_count + (fromOther && counts ? 1 : 0),
    mention_count: chat.mention_count + mention,
  };
  const rest = chats.filter((_, i) => i !== at);
  const key = sortKey(patched);
  const to = rest.findIndex((c) => sortKey(c) <= key);
  rest.splice(to < 0 ? rest.length : to, 0, patched);
  return rest;
}

/**
 * A read marker (this device or another — `comm_read_sync`, 0871). Moving it
 * past the chat's newest message reads everything, so both counts are 0 —
 * exact. Moving it anywhere else (Mark as unread, or a marker short of the
 * newest message) changes counts only the database can recount: null.
 * A chat with mentions is re-read too: a mention may sit on a thread reply newer
 * than the chat's newest top-level message, which this cannot see.
 */
export function patchChatRead(
  chats: readonly ConversationSummary[],
  conversationId: string | null,
  lastReadAt: string | null,
): ConversationSummary[] | null {
  if (!conversationId || !lastReadAt) return null;
  const at = chats.findIndex((c) => c.id === conversationId);
  if (at < 0) return null;
  const chat = chats[at];
  const newest = Date.parse(chat.last_message_at ?? chat.created_at);
  const read = Date.parse(lastReadAt);
  if (Number.isNaN(read) || Number.isNaN(newest) || read < newest) return null;
  if (chat.mention_count > 0) return null;
  if (chat.unread_count === 0 && chat.last_read_at === lastReadAt) return chats as ConversationSummary[];
  const next = chats.slice();
  next[at] = { ...chat, unread_count: 0, last_read_at: lastReadAt };
  return next;
}
