"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { getAppUser } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";
import { allow } from "@/lib/rate-limit";
import { notifyForMessage } from "./notify";
import { createChannelInput, type CreateChannelInput } from "./channels";
import { resolveRecords, searchRecords } from "./records";
import {
  getFrequentMentions,
  getMessages,
  getMessagesByIds,
  getSavedPage,
  getMentionsPage,
  type MentionItem,
  type SavedItem,
  type SavedQuery,
  getConversation,
  getPinned,
  getThread,
  listMyConversations,
  mentionNames,
  searchDirectory,
  searchMessages,
} from "./service";
import {
  COMM_BUCKET,
  commErrorText,
  createGroupInput,
  editMessageInput,
  memberIdsInput,
  memberRoleInput,
  reactionInput,
  setReactionInput,
  recordRefInput,
  isRecordKind,
  sendMessageInput,
  updateConversationInput,
  type CommMember,
  type CommMessage,
  type CommReaction,
  type ConversationSummary,
  type CreateGroupInput,
  type DirectoryPerson,
  type MessageHit,
  type MessagePage,
  type RecordPreview,
  type SendMessageInput,
  type SendResult,
  type UpdateConversationInput,
} from "./types";

/**
 * Writes for the Communication Hub (0737).
 *
 * ## THE GUARD IS THE RPC, NOT THIS FILE
 *
 * Every write calls a SECURITY DEFINER function that takes the actor from
 * `auth.uid()` and checks membership / ownership / `communication:*` itself,
 * so a request crafted around this file is refused by Postgres the same way.
 * What this file adds: Zod at the door, a sentence instead of a driver message,
 * a `can()` pre-check where it saves a round trip, the audit row, and the
 * storage clean-up the database cannot do.
 *
 * Nothing here accepts a sender, author or member id for the CALLER — there is
 * no parameter to forge (spec §10).
 *
 * ## NO REVALIDATION ON A SEND
 *
 * A message is appended by the screen (optimistic, then reconciled with the
 * returned row) and fanned out by Realtime. Re-rendering the route on every
 * keystroke-and-Enter would flicker the whole hub under the operator — the
 * reason lib/orders/community/actions.ts gives for `markChannelRead`.
 * Structural changes (a new conversation, a join, a rename) DO revalidate.
 *
 * ## ALERTS GO OUT AFTER THE REPLY (phase 4, lib/comms/notify.ts)
 *
 * A send answers the composer first; `after()` then hands the RPC's
 * `mentioned` ids to `notify()`. Only when `created` is true — a retried send
 * that found its message already there alerts nobody — and every alert is
 * keyed on the message id (0746), so even a second run cannot alert twice.
 */

type Fail = { ok: false; error: string };
type Result = { ok: true; id?: string } | Fail;

function fail(error: string): Fail {
  return { ok: false, error };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function revHub(): void {
  revalidatePath("/comms", "layout");
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

/**
 * The caller's own Favourite / Archived flags on one chat (0764). Only the
 * flag passed changes. Personal — it writes the caller's membership row, so
 * nobody else's Pulse moves.
 */
export async function setChatFlags(input: { conversation_id: string; favorite?: boolean; archived?: boolean }): Promise<Result> {
  const id = input?.conversation_id;
  if (typeof id !== "string" || !UUID_RE.test(id)) return fail("Unknown conversation.");
  const favorite = typeof input.favorite === "boolean" ? input.favorite : null;
  const archived = typeof input.archived === "boolean" ? input.archived : null;
  if (favorite === null && archived === null) return fail("Nothing to change.");
  const s = await createClient();
  const { error } = await s.rpc("comm_set_chat_flags", { p_conv: id, p_favorite: favorite, p_archived: archived });
  if (error) return fail(commErrorText(error, "That change could not be saved."));
  revHub();
  return { ok: true };
}

/** Open (or find) the one direct conversation with `otherUserId`. */
export async function openDirect(otherUserId: string): Promise<Result> {
  if (typeof otherUserId !== "string" || !otherUserId) return fail("Pick someone to message.");
  const s = await createClient();
  const { data, error } = await s.rpc("comm_open_direct", { p_other: otherUserId });
  if (error || !data) return fail(commErrorText(error, "That conversation could not be opened."));
  revHub();
  return { ok: true, id: data as string };
}

export async function createGroup(input: CreateGroupInput): Promise<Result> {
  const parsed = createGroupInput.safeParse(input);
  if (!parsed.success) return fail("Add at least one person to the group.");
  const s = await createClient();
  const { data, error } = await s.rpc("comm_create_group", {
    p_name: parsed.data.name,
    p_member_ids: parsed.data.member_ids,
  });
  if (error || !data) return fail(commErrorText(error, "The group could not be created."));
  revHub();
  return { ok: true, id: data as string };
}

/**
 * Create a channel (0751). No pre-check here: since 0874 only a Super Admin or
 * someone a Super Admin switched on may, and the RPC is where that is decided.
 * `create_key` makes a retried submit return the first channel.
 */
export async function createChannel(input: CreateChannelInput): Promise<Result> {
  const parsed = createChannelInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the channel details.");
  const d = parsed.data;
  const s = await createClient();
  const { data, error } = await s.rpc("comm_create_channel", {
    p_name: d.name,
    p_visibility: d.visibility,
    p_topic: d.topic,
    p_department_id: d.department_id,
    p_member_ids: d.member_ids,
    p_description: d.description,
    p_create_key: d.create_key,
  });
  if (error || !data) return fail(commErrorText(error, "The channel could not be created."));
  await writeAudit({
    action: "comm.channel_created",
    entityType: "comm_conversation",
    entityId: data as string,
    metadata: { name: d.name, visibility: d.visibility, department_id: d.department_id },
  });
  revHub();
  return { ok: true, id: data as string };
}

/** Rename, re-topic, or (un)archive a group or channel. */
export async function updateConversation(input: UpdateConversationInput): Promise<Result> {
  const parsed = updateConversationInput.safeParse(input);
  if (!parsed.success) return fail("Check the name and topic.");
  const d = parsed.data;
  const s = await createClient();
  const { error } = await s.rpc("comm_update_conversation", {
    p_conv: d.conversation_id,
    p_name: d.name,
    p_topic: d.topic,
    p_archived: d.archived,
  });
  if (error) return fail(commErrorText(error, "The conversation could not be updated."));
  await writeAudit({
    action: d.archived === true ? "comm.archived" : d.archived === false ? "comm.unarchived" : "comm.renamed",
    entityType: "comm_conversation",
    entityId: d.conversation_id,
    metadata: { name: d.name, topic: d.topic },
  });
  revHub();
  return { ok: true };
}

export async function joinChannel(conversationId: string): Promise<Result> {
  const s = await createClient();
  const { error } = await s.rpc("comm_join_channel", { p_conv: conversationId });
  if (error) return fail(commErrorText(error, "That channel could not be joined."));
  revHub();
  return { ok: true };
}

/** Leave a group or channel. You keep what was said before you left. */
export async function leaveConversation(conversationId: string): Promise<Result> {
  const me = await getAppUser();
  if (!me) return fail("You are signed out.");
  const s = await createClient();
  const { error } = await s.rpc("comm_remove_member", { p_conv: conversationId, p_user: me.id });
  if (error) return fail(commErrorText(error, "You could not leave this conversation."));
  revHub();
  return { ok: true };
}

export async function addMembers(conversationId: string, userIds: string[]): Promise<Result & { added?: number }> {
  const parsed = memberIdsInput.safeParse({ conversation_id: conversationId, user_ids: userIds });
  if (!parsed.success) return fail("Pick at least one person to add.");
  const s = await createClient();
  const { data, error } = await s.rpc("comm_add_members", {
    p_conv: parsed.data.conversation_id,
    p_user_ids: parsed.data.user_ids,
  });
  if (error) return fail(commErrorText(error, "Those people could not be added."));
  await writeAudit({
    action: "comm.members_added",
    entityType: "comm_conversation",
    entityId: parsed.data.conversation_id,
    metadata: { user_ids: parsed.data.user_ids, added: data },
  });
  revHub();
  return { ok: true, added: (data as number) ?? 0 };
}

export async function removeMember(conversationId: string, userId: string): Promise<Result> {
  const s = await createClient();
  const { error } = await s.rpc("comm_remove_member", { p_conv: conversationId, p_user: userId });
  if (error) return fail(commErrorText(error, "That person could not be removed."));
  await writeAudit({
    action: "comm.member_removed",
    entityType: "comm_conversation",
    entityId: conversationId,
    metadata: { user_id: userId },
  });
  revHub();
  return { ok: true };
}

export async function setMemberRole(conversationId: string, userId: string, role: string): Promise<Result> {
  const parsed = memberRoleInput.safeParse({ conversation_id: conversationId, user_id: userId, role });
  if (!parsed.success) return fail("Unknown role.");
  const s = await createClient();
  const { error } = await s.rpc("comm_set_member_role", {
    p_conv: parsed.data.conversation_id,
    p_user: parsed.data.user_id,
    p_role: parsed.data.role,
  });
  if (error) return fail(commErrorText(error, "The role could not be changed."));
  await writeAudit({
    action: "comm.member_role",
    entityType: "comm_conversation",
    entityId: parsed.data.conversation_id,
    metadata: { user_id: parsed.data.user_id, role: parsed.data.role },
  });
  revHub();
  return { ok: true };
}

/** Add the linked department's logins. Adds only; never re-adds someone removed. */
export async function syncDepartmentMembers(conversationId: string): Promise<Result & { added?: number }> {
  const s = await createClient();
  const { data, error } = await s.rpc("comm_sync_department_members", { p_conv: conversationId });
  if (error) return fail(commErrorText(error, "The department's people could not be added."));
  await writeAudit({
    action: "comm.department_synced",
    entityType: "comm_conversation",
    entityId: conversationId,
    metadata: { added: data },
  });
  revHub();
  return { ok: true, added: (data as number) ?? 0 };
}

export async function setMuted(conversationId: string, muted: boolean): Promise<Result> {
  const s = await createClient();
  const { error } = await s.rpc("comm_set_muted", { p_conv: conversationId, p_muted: !!muted });
  if (error) return fail(commErrorText(error, "That could not be changed."));
  return { ok: true };
}

/** Move the read marker forward to `until` (default now). Not revalidated — a badge, not a page. */
export async function markRead(conversationId: string, until?: string | null): Promise<Result> {
  const s = await createClient();
  const { error } = await s.rpc("comm_mark_read", { p_conv: conversationId, p_until: until ?? null });
  if (error) return fail(commErrorText(error, "The conversation could not be marked read."));
  await clearChatAlerts(s, conversationId, until ?? null);
  return { ok: true };
}

/**
 * READING A CHAT CLEARS ITS ALERTS — IN THE APP TOO (user 2026-11-28, artifact
 * "Pulse Alerts Fix": "new notification varanum … mention … notification
 * varanum"). Pulse sends ONE unread alert per chat (lib/comms/notify.ts), and
 * the next one waits until that alert is read. Only 0871's trigger cleared it,
 * so on a database without 0871 a chat went silent after its first alert until
 * the person tapped it in the bell. This is the same update the trigger makes,
 * on the caller's OWN rows (0746's column grant on read_at): harmless twice,
 * and it works whether or not 0871 is there. A partial read (`until`) clears
 * only the alerts it has reached, as the trigger does.
 */
const CHAT_ALERTS = ["comms.direct_message", "comms.mention", "comms.channel_post"];
async function clearChatAlerts(
  s: Awaited<ReturnType<typeof createClient>>,
  conversationId: string,
  until: string | null,
): Promise<void> {
  const me = await getAppUser().catch(() => null);
  if (!me || !UUID_RE.test(conversationId)) return;
  let q = s
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", me.id)
    .eq("href", `/comms/c/${conversationId}`)
    .in("event_key", CHAT_ALERTS)
    .is("read_at", null);
  if (until) q = q.lte("created_at", until);
  await q; // a refusal leaves the bell as it was; the chat itself is already read
}

/**
 * 0933: when each person first read one of MY messages, by user id. `null` means
 * the answer is unavailable (including before 0933 is applied), which the screen
 * must not present as "no time was recorded".
 */
export async function messageReadTimes(messageId: string): Promise<Record<string, string> | null> {
  if (typeof messageId !== "string" || !UUID_RE.test(messageId)) return null;
  const s = await createClient();
  const { data, error } = await s.rpc("comm_message_read_times", { p_message: messageId });
  if (error) return null;
  const rows = (data ?? []) as { user_id: string; read_at: string }[];
  return Object.fromEntries(rows.map((r) => [r.user_id, r.read_at]));
}

/** Who I mention most in this chat. Empty on any failure: the @ list is then plain A to Z. */
export async function loadFrequentMentions(conversationId: string): Promise<string[]> {
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return [];
  try {
    return await getFrequentMentions(conversationId);
  } catch {
    return [];
  }
}

/** 0810: move the read marker back so the chat shows unread again (person chat ⌄ menu). */
export async function markUnread(conversationId: string): Promise<Result> {
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return fail("Unknown conversation.");
  const s = await createClient();
  const { error } = await s.rpc("comm_mark_unread", { p_conv: conversationId });
  if (error) return fail(commErrorText(error, "The chat could not be marked unread."));
  revHub();
  return { ok: true };
}

/** 0810: block / unblock one person in direct chats. The caller's own list. */
export async function setBlocked(userId: string, blocked: boolean): Promise<Result> {
  if (typeof userId !== "string" || !UUID_RE.test(userId)) return fail("Unknown person.");
  const s = await createClient();
  const { error } = await s.rpc("comm_set_blocked", { p_user: userId, p_blocked: !!blocked });
  if (error) return fail(commErrorText(error, blocked ? "That person could not be blocked." : "That person could not be unblocked."));
  await writeAudit({ action: blocked ? "comm.blocked" : "comm.unblocked", entityType: "profile", entityId: userId });
  revHub();
  return { ok: true };
}

/** 0810: remove a chat and its messages from the caller's Pulse only. */
export async function deleteChatForMe(conversationId: string): Promise<Result> {
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return fail("Unknown conversation.");
  const s = await createClient();
  const { error } = await s.rpc("comm_delete_chat_for_me", { p_conv: conversationId });
  if (error) return fail(commErrorText(error, "The conversation could not be deleted."));
  revHub();
  return { ok: true };
}

/**
 * 0838: Clear chat — hide every message now in the chat from the caller's view
 * only. Unlike deleteChatForMe the chat stays in the list with its pin, mute
 * and archive untouched; other members keep every message.
 */
export async function clearChatForMe(conversationId: string): Promise<Result> {
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return fail("Unknown conversation.");
  const s = await createClient();
  const { error } = await s.rpc("comm_clear_chat_for_me", { p_conv: conversationId });
  if (error) return fail(commErrorText(error, "The chat could not be cleared."));
  revHub();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/**
 * Send. RETRY-SAFE: the browser mints `client_id` once per typed message and
 * resends the same one after a failure, so a send that reached the database
 * before the connection dropped is returned (`created: false`), not doubled.
 */
export async function sendMessage(input: SendMessageInput): Promise<SendResult> {
  const parsed = sendMessageInput.safeParse(input);
  if (!parsed.success) return fail("That message could not be read.");
  const d = parsed.data;
  const body = d.body && d.body.trim() ? d.body : null;
  if (!body && d.attachments.length === 0) return fail("Type a message or attach a file.");

  // THE ID FROM THE TOKEN (2026-11-25, artifact "Pulse at chat speed", change
  // 2): the full user — a database round trip — was loaded before the message
  // could go, only for the sender's name in the alert. The JWT is verified
  // locally; the name is read in after(), once the reply has gone back.
  // comm_send_message's comm_actor() is still the guard.
  const s = await createClient();
  const { data: claims } = await s.auth.getClaims();
  const meId = typeof claims?.claims?.sub === "string" ? claims.claims.sub : null;
  if (!meId) return fail("You are signed out.");
  // Per-instance only (lib/rate-limit.ts says so); it stops a stuck key or a
  // script, it is not the guard. 30 sends in 10 s is far past any typist.
  if (!allow(`comm-send:${meId}`, 30, 10_000)) return fail("You are sending too fast. Wait a moment.");

  const { data, error } = await s.rpc("comm_send_message", {
    p_conv: d.conversation_id,
    p_client_id: d.client_id,
    p_body: body,
    p_parent_id: d.parent_id,
    p_attachments: d.attachments,
  });
  if (error || !data) return fail(commErrorText(error, "The message was not sent. Try again."));
  const r = data as { id: string; created: boolean; created_at: string; mentioned: string[] };
  // 0872: the copy of a thread reply is tied to it, so the chat can say
  // "replied to a thread". Before 0872 is applied the function is missing; the
  // message has still been sent, it simply reads as an ordinary one.
  // ONE SEND, ONE ALERT (user 2026-11-20, screenshot 1000263710: three
  // "SUDHAN mentioned you" in two minutes). A thread reply with "Also send to
  // the chat" is TWO messages — the reply and this copy — carrying the same
  // @mention, and each was keyed on its own id, so the person mentioned was
  // told twice (and pushed twice). The first fix keyed the copy's alert on the
  // REPLY's id, but that only worked once 0872 was on the database; without it
  // the copy still alerted under its own id (user 2026-11-21, "Raagam Admin
  // mentioned you in #Test2" twice at 11:53; artifact "Pulse – One message,
  // one alert", option B). So the copy now raises NO alert of its own at all — the reply it copies already
  // told everyone it names, with the same words. That holds with or without
  // 0872, and a browser that names a thread_reply_id it does not own can only
  // silence its own message.
  const isThreadCopy = !!d.thread_reply_id && !d.parent_id;
  if (r.created && isThreadCopy) {
    await s.rpc("comm_mark_thread_copy", { p_copy: r.id, p_reply: d.thread_reply_id });
  }
  // 0876: a swipe-to-reply ties the reply to the message it quotes. The reply
  // is already sent; before 0876 is applied (or if the quoted message was
  // deleted meanwhile) it simply reads as an ordinary message.
  if (r.created && d.quote_of_id && !d.parent_id) {
    await s.rpc("comm_mark_quote", { p_message: r.id, p_quoted: d.quote_of_id });
  }
  if (r.created && !isThreadCopy) {
    after(async () => {
      const me = await getAppUser().catch(() => null);
      await notifyForMessage({
        conversationId: d.conversation_id,
        messageId: r.id,
        // A FORWARDED copy alerts nobody it names (artifact K4Jq8Q6745X876UycgHZ3k):
        // the mention was for the chat it was first written in.
        mentioned: d.forwarded ? [] : (r.mentioned ?? []),
        senderId: meId,
        senderName: me?.fullName ?? null,
        isNewMessage: true,
      }).catch(() => {});
    });
  }
  return { ok: true, id: r.id, created_at: r.created_at, created: r.created };
}

export async function editMessage(messageId: string, body: string): Promise<Result> {
  const parsed = editMessageInput.safeParse({ message_id: messageId, body });
  if (!parsed.success) return fail("That message could not be read.");
  const me = await getAppUser();
  if (!me) return fail("You are signed out.");
  // Same abuse guard as a send: an edit rewrites a message every reader sees.
  if (!allow(`comm-edit:${me.id}`, 30, 10_000)) return fail("You are editing too fast. Wait a moment.");
  const s = await createClient();
  const { data, error } = await s.rpc("comm_edit_message", { p_message: parsed.data.message_id, p_body: parsed.data.body });
  if (error) return fail(commErrorText(error, "The message could not be edited."));
  // An edit that ADDS a mention tells only the person just added (the RPC
  // returns newly mentioned ids alone); the message-id key stops a repeat.
  const added = ((data as { mentioned?: string[] } | null)?.mentioned ?? []).filter((u) => typeof u === "string");
  if (added.length > 0) {
    after(async () => {
      const { data: row } = await s.from("comm_messages").select("conversation_id").eq("id", parsed.data.message_id).maybeSingle();
      const conversationId = (row as { conversation_id?: string } | null)?.conversation_id;
      if (!conversationId) return;
      await notifyForMessage({
        conversationId,
        messageId: parsed.data.message_id,
        mentioned: added,
        senderId: me.id,
        senderName: me.fullName,
        isNewMessage: false,
      }).catch(() => {});
    });
  }
  return { ok: true };
}

/**
 * Delete (soft). The RPC decides who may, clears the row, and hands back the
 * attachment keys; only THEN are the bytes removed — with the service role,
 * because the bucket deliberately has no DELETE policy. A key reaches the admin
 * client only after Postgres has confirmed this caller may delete its message.
 *
 * FROM 0954 THE RPC HANDS BACK NO KEYS: nothing sent is ever lost (user 2026-12-01).
 * The text goes to `comm_message_history` and the files to `comm_attachment_archive`
 * before the row is cleared, so the removal below runs over an empty list and the files
 * stay — unreachable to members (no attachment row), kept for the record. Left in place so
 * this action works unchanged on either side of the migration.
 */
export async function deleteMessage(messageId: string): Promise<Result> {
  const s = await createClient();
  const { data, error } = await s.rpc("comm_delete_message", { p_message: messageId });
  if (error) return fail(commErrorText(error, "The message could not be deleted."));
  const paths = ((data as { paths?: string[] } | null)?.paths ?? []).filter((p) => typeof p === "string");
  if (paths.length > 0) {
    // Best effort: the row is already gone, so a failure here leaves orphaned
    // bytes nobody can reach (comm_can_read_file finds no attachment row), not
    // a visible attachment. Logged rather than surfaced.
    const { error: rmErr } = await createAdminClient().storage.from(COMM_BUCKET).remove(paths);
    if (rmErr) console.error("comm: attachment bytes not removed", rmErr.message);
  }
  await writeAudit({
    action: "comm.message_deleted",
    entityType: "comm_message",
    entityId: messageId,
    metadata: { attachments: paths.length },
  });
  return { ok: true };
}

/**
 * "Delete for me" (0807): the message leaves the caller's own view and nobody
 * else's. Allowed on any message the caller can read, theirs or not. Nothing is
 * cleared and no file is removed — that is Delete for everyone (deleteMessage).
 */
export async function hideMessage(messageId: string): Promise<Result> {
  const s = await createClient();
  const { error } = await s.rpc("comm_hide_message", { p_message: messageId });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") {
      return fail("Delete for me is not set up in this database yet. Ask your administrator to apply migration 0807.");
    }
    return fail(commErrorText(error, "The message could not be deleted for you."));
  }
  return { ok: true };
}

/**
 * Put the caller's reaction into the state they asked for (0760). Idempotent,
 * so a double click or a retry cannot flip it back; the answer carries the
 * message's reactions as the DATABASE now holds them, so the optimistic chip
 * is replaced by the truth, whichever way the race went.
 */
export async function setReaction(
  messageId: string,
  emoji: string,
  on: boolean,
): Promise<Result & { changed?: boolean; reactions?: CommReaction[] }> {
  const parsed = setReactionInput.safeParse({ message_id: messageId, emoji, on });
  if (!parsed.success) return fail("That reaction cannot be used.");
  const me = await getAppUser();
  if (!me) return fail("You are signed out.");
  if (!allow(`comm-react:${me.id}`, 60, 10_000)) return fail("You are reacting too fast. Wait a moment.");
  const s = await createClient();
  const { data, error } = await s.rpc("comm_set_reaction", {
    p_message: parsed.data.message_id,
    p_emoji: parsed.data.emoji,
    p_on: parsed.data.on,
  });
  if (error) return fail(commErrorText(error, "The reaction was not saved."));
  const changed = (data as { changed?: boolean } | null)?.changed === true;
  const now = await s.rpc("comm_message_reactions", { p_message: parsed.data.message_id });
  if (now.error) return { ok: true, changed };
  const reactions = ((now.data ?? []) as { emoji: string; count: number; mine: boolean; user_ids: string[] }[]).map(
    (r) => ({ emoji: r.emoji, count: r.count, mine: r.mine, users: r.user_ids ?? [] }),
  );
  return { ok: true, changed, reactions };
}

/** The next page of the Saved list, or the list under new filters (0763). */
/** Pulse ▸ Mentions: the next page, or the Unread view (user 2026-11-06). */
export async function loadMentions(query: { cursor?: string | null; unreadOnly?: boolean }): Promise<
  { ok: true; items: MentionItem[]; next: string | null } | Fail
> {
  try {
    return { ok: true, ...(await getMentionsPage({ cursor: query.cursor ?? null, unreadOnly: !!query.unreadOnly })) };
  } catch {
    return fail("Mentions could not be loaded.");
  }
}

/**
 * Pulse ▸ Mentions ▸ Mark all as read: moves the read point of each chat that
 * holds an unread mention — the same marker opening the chat moves, so the
 * chat's own unread count clears with it (that is what "read" means here).
 */
export async function markMentionsRead(conversationIds: string[]): Promise<Result> {
  const ids = Array.from(new Set(conversationIds)).filter((id) => typeof id === "string" && UUID_RE.test(id));
  if (ids.length === 0) return { ok: true };
  if (ids.length > 200) return fail("Too many chats at once.");
  const s = await createClient();
  for (const id of ids) {
    const { error } = await s.rpc("comm_mark_read", { p_conv: id, p_until: null });
    if (error) return fail(commErrorText(error, "The mentions could not be marked read."));
  }
  revHub();
  return { ok: true };
}

export async function loadSaved(query: SavedQuery): Promise<{ ok: true; items: SavedItem[]; next: string | null } | Fail> {
  const kinds = ["channel", "direct", "group", "thread"];
  if (query.kind && !kinds.includes(query.kind)) return fail("Unknown conversation type.");
  if ((query.q ?? "").length > 200) return fail("Keep the search to 200 characters.");
  try {
    return { ok: true, ...(await getSavedPage(query)) };
  } catch {
    return fail("Saved messages could not be loaded.");
  }
}

/** Re-read named messages after Realtime reported a change to them. */
export async function loadMessagesById(
  conversationId: string,
  ids: string[],
): Promise<{ ok: true; messages: CommMessage[] } | Fail> {
  try {
    return { ok: true, messages: await getMessagesByIds(conversationId, ids) };
  } catch {
    return fail("Messages could not be refreshed.");
  }
}

export async function toggleReaction(messageId: string, emoji: string): Promise<Result & { on?: boolean }> {
  const parsed = reactionInput.safeParse({ message_id: messageId, emoji });
  if (!parsed.success) return fail("That reaction cannot be used.");
  const s = await createClient();
  const { data, error } = await s.rpc("comm_toggle_reaction", {
    p_message: parsed.data.message_id,
    p_emoji: parsed.data.emoji,
  });
  if (error) return fail(commErrorText(error, "The reaction was not saved."));
  return { ok: true, on: data === true };
}

export async function setPinned(messageId: string, pinned: boolean): Promise<Result> {
  const s = await createClient();
  const { error } = await s.rpc("comm_set_pin", { p_message: messageId, p_pinned: !!pinned });
  if (error) return fail(commErrorText(error, "The pin was not changed."));
  return { ok: true };
}

/** Saved messages are your own bookmarks — the one direct-write table (0737). */
export async function setSaved(messageId: string, saved: boolean): Promise<Result> {
  if (typeof messageId !== "string" || !/^[0-9a-f-]{36}$/i.test(messageId) || typeof saved !== "boolean") {
    return fail("That message could not be found.");
  }
  const me = await getAppUser();
  if (!me) return fail("You are signed out.");
  if (!allow(`comm-save:${me.id}`, 60, 10_000)) return fail("You are saving too fast. Wait a moment.");
  const s = await createClient();
  const { error } = saved
    ? await s.from("comm_saved").upsert({ user_id: me.id, message_id: messageId }, { onConflict: "user_id,message_id", ignoreDuplicates: true })
    : await s.from("comm_saved").delete().eq("user_id", me.id).eq("message_id", messageId);
  if (error) return fail(saved ? "That message could not be saved." : "That message could not be removed from saved.");
  revalidatePath("/comms/saved");
  return { ok: true };
}

/**
 * A short-lived link to an attachment. Signed AS THE CALLER, so the bucket's
 * read policy (comm_can_read_file: you can read the message it is on) decides —
 * a guessed key signs nothing. 60 s, as file-attachments.tsx does: long enough
 * to open, too short to forward.
 */
export async function attachmentUrl(storagePath: string): Promise<{ ok: true; url: string } | Fail> {
  if (typeof storagePath !== "string" || !storagePath) return fail("That file could not be found.");
  const s = await createClient();
  const { data, error } = await s.storage.from(COMM_BUCKET).createSignedUrl(storagePath, 60);
  if (error || !data?.signedUrl) return fail("That file could not be opened.");
  return { ok: true, url: data.signedUrl };
}

// ---------------------------------------------------------------------------
// Reads the screen calls after first paint (older pages, threads, pickers)
// ---------------------------------------------------------------------------

/**
 * THE CHAT LIST ALONE (2026-11-24, artifact "Make Pulse fast", change 1). A new
 * message used to `router.refresh()` the whole Pulse layout and the open page —
 * the list, workspace, communities, both photo maps, favourites, the open chat
 * and its messages — on every open Pulse, for every message. The list is the
 * only thing a new message changes, so this re-reads exactly that. Unread
 * counts still come from the database, never counted in the browser. Read
 * through RLS as the caller, like the layout's own read.
 */
export async function loadMyChats(): Promise<{ ok: true; chats: ConversationSummary[] } | Fail> {
  try {
    return { ok: true, chats: await listMyConversations() };
  } catch {
    return fail("The chat list could not be loaded.");
  }
}

export async function loadMessages(
  conversationId: string,
  before: string | null,
): Promise<{ ok: true; page: MessagePage } | Fail> {
  try {
    return { ok: true, page: await getMessages(conversationId, before) };
  } catch {
    return fail("Older messages could not be loaded. Try again.");
  }
}

export async function loadThread(
  parentId: string,
): Promise<{ ok: true; parent: CommMessage; replies: CommMessage[] } | Fail> {
  try {
    const t = await getThread(parentId);
    if (!t) return fail("That thread could not be found.");
    return { ok: true, ...t };
  } catch {
    return fail("The thread could not be loaded. Try again.");
  }
}

/**
 * 0811: the caller opened this thread -- its replies stop reading unread in
 * Pulse's Threads section. Quiet before 0811 is applied: a missing function is
 * a missing dot, never an error over a thread that opened fine.
 */
export async function markThreadSeen(parentId: string): Promise<Result> {
  if (typeof parentId !== "string" || !UUID_RE.test(parentId)) return fail("Unknown thread.");
  const s = await createClient();
  const { error } = await s.rpc("comm_mark_thread_seen", { p_parent: parentId });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return { ok: true };
    return fail(commErrorText(error, "The thread could not be marked read."));
  }
  revHub();
  return { ok: true };
}

export async function loadPinned(conversationId: string): Promise<{ ok: true; messages: CommMessage[] } | Fail> {
  try {
    return { ok: true, messages: await getPinned(conversationId) };
  } catch {
    return fail("Pinned messages could not be loaded. Try again.");
  }
}

export async function findPeople(query: string, limit = 20): Promise<{ ok: true; people: DirectoryPerson[] } | Fail> {
  // `limit` is browser input: the New chat panel lists the directory A–Z
  // (new-chat-panel.tsx) and asks for more than a picker's 20, never unbounded.
  const n = Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 300) : 20;
  try {
    return { ok: true, people: await searchDirectory(query, n) };
  } catch {
    return fail("People could not be searched. Try again.");
  }
}

/**
 * One chat's members, for the @ list of Send to… (components/comms/share-screen.tsx,
 * user 2026-11-30, artifact "Pulse Share Mentions": "mention is not visible in
 * members"). The share screen has no open conversation to read members from, so
 * it asks per picked chat. The same read the chat itself opens with
 * (`getConversation`), so the list offers exactly who the composer would.
 */
export async function loadMentionMembers(
  conversationId: string,
): Promise<{ ok: true; members: CommMember[]; meId: string | null } | Fail> {
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return fail("Pick a chat.");
  try {
    const [conv, me] = await Promise.all([getConversation(conversationId), getAppUser().catch(() => null)]);
    if (!conv) return fail("That chat could not be opened.");
    return { ok: true, members: conv.members, meId: me?.id ?? null };
  } catch {
    return fail("The chat's members could not be loaded.");
  }
}

/** Names for @mentioned people outside this chat (see `mentionNames`). Empty on any failure: "@someone" stays. */
export async function loadMentionNames(ids: string[]): Promise<Record<string, string | null>> {
  if (!Array.isArray(ids)) return {};
  const clean = Array.from(new Set(ids.filter((v) => typeof v === "string" && UUID_RE.test(v)).map((v) => v.toLowerCase())));
  if (clean.length === 0) return {};
  try {
    return Object.fromEntries(await mentionNames(clean));
  } catch {
    return {};
  }
}

export async function findMessages(query: string): Promise<{ ok: true; hits: MessageHit[] } | Fail> {
  try {
    return { ok: true, hits: await searchMessages(query) };
  } catch {
    return fail("Messages could not be searched. Try again.");
  }
}

// ---------------------------------------------------------------------------
// ERP record links (phase 6) — resolved AS THE CALLER, never the admin client
// ---------------------------------------------------------------------------

/**
 * Previews for the record links on screen, keyed `kind:id`. Links the caller
 * may not see are absent from the answer; the chip then says so. Malformed refs
 * are dropped before any query (a ref is browser input).
 */
export async function resolveRecordLinks(
  refs: { kind: string; id: string }[],
): Promise<{ ok: true; previews: Record<string, RecordPreview> } | Fail> {
  if (!Array.isArray(refs)) return fail("Those links could not be read.");
  const valid = refs.slice(0, 50).flatMap((r) => {
    const p = recordRefInput.safeParse(r);
    return p.success ? [{ kind: p.data.kind, id: p.data.id.toLowerCase() }] : [];
  });
  try {
    return { ok: true, previews: await resolveRecords(valid) };
  } catch {
    return fail("Linked records could not be loaded. Try again.");
  }
}

/** Search one kind of record by its number, for the composer's link picker. */
export async function findRecords(
  kind: string,
  query: string,
): Promise<{ ok: true; records: RecordPreview[] } | Fail> {
  if (!isRecordKind(kind)) return fail("Pick what kind of record to link.");
  try {
    const records = await searchRecords(kind, typeof query === "string" ? query.slice(0, 60) : "");
    if (records === null) return fail("You do not have access to that kind of record.");
    return { ok: true, records };
  } catch {
    return fail("Records could not be searched. Try again.");
  }
}
