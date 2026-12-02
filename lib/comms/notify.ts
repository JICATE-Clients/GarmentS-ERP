import "server-only";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { notify, pushAgain } from "@/lib/notifications/notify";

/**
 * Who hears about a message (spec §6), through the EXISTING `notify()` — one
 * notifications table, one bell, one push fan-out, one admin switch per event.
 *
 *   * `comms.mention` — everyone the database says was mentioned. Those ids
 *     come back from `comm_send_message` / `comm_edit_message`, which keep only
 *     ACTIVE MEMBERS of the conversation, so a mention can never notify an
 *     outsider or reveal a private conversation to one. Sent even to a member
 *     who muted the conversation: being named is the point of a mention.
 *   * `comms.direct_message` — the other people in a DM or group, unless they
 *     muted it or were just mentioned (one alert, not two).
 *   * `comms.channel_post` — a channel's members who set its 🔔 to "All new
 *     posts" (0942, user 2026-11-28, artifact "Channel Notify Fix", option A).
 *     Everyone else hears about a channel only when @mentioned, which is where
 *     0942 starts every member — Slack's default.
 *
 * ONE UNREAD ALERT PER CONVERSATION. A colleague sending eight quick lines
 * must not buzz a phone eight times: anyone who still has an UNREAD
 * comms.direct_message for this conversation is skipped. Reading it (the bell,
 * or opening the conversation's notifications page) re-arms the next one.
 *
 * NO MESSAGE TEXT IN THE ALERT (spec §8: "avoid copying … contents into
 * notification payloads"). A notification row outlives the message — it
 * survives an edit, a delete, and the reader being removed from the
 * conversation — so it says who and where, and the link re-checks access when
 * it opens.
 *
 * EVERY ALERT IS KEYED ON THE MESSAGE ID (`dedupeKey`, 0746), so a retried send
 * or an edit that re-mentions someone cannot alert anyone twice.
 */
export async function notifyForMessage(args: {
  conversationId: string;
  messageId: string;
  /** Only ids the RPC returned — never parsed from the body here. */
  mentioned: string[];
  senderId: string;
  senderName: string | null;
  /** False for an edit: an edit never re-sends the DM alert. */
  isNewMessage: boolean;
}): Promise<void> {
  const { conversationId, messageId, senderId } = args;
  const href = `/comms/c/${conversationId}`;
  const who = args.senderName?.trim() || "Someone";

  // Read AS THE SENDER: RLS returns this conversation only because they are in it.
  const s = await createClient();
  const [convR, memR] = await Promise.all([
    s.from("comm_conversations").select("kind, name").eq("id", conversationId).maybeSingle(),
    s.from("comm_members").select("user_id, muted, notify_level").eq("conversation_id", conversationId).is("removed_at", null),
  ]);
  if (convR.error || !convR.data || memR.error) return;
  const conv = convR.data as { kind: "direct" | "group" | "channel"; name: string | null };
  const members = (memR.data ?? []) as { user_id: string; muted: boolean; notify_level?: string | null }[];
  // 0751: a member who chose "Nothing" is not alerted even when @mentioned.
  const active = new Set(members.filter((m) => m.notify_level !== "none").map((m) => m.user_id));

  const where =
    conv.kind === "channel" ? `in #${conv.name ?? "channel"}` : conv.kind === "group" ? `in ${conv.name?.trim() || "a group"}` : "in a direct message";

  const mentioned = [...new Set(args.mentioned)].filter((u) => u !== senderId && active.has(u));

  // ONE UNREAD MENTION PER CHAT AND SENDER (user 2026-11-21, artifact "Pulse –
  // One message, one alert", option B; phone and laptop alike — the bell and
  // the push both come from here). Someone still holding an UNREAD "X
  // mentioned you" for this chat is not given a second row and is not buzzed
  // again: that row is counted up ("mentioned you 3 times") and moved to the
  // top. Reading it re-arms the next one — the rule direct messages follow
  // below. An edit that adds a mention counts the same way.
  let fresh = mentioned;
  if (mentioned.length > 0) {
    const admin = createAdminClient();
    const { data: openRows } = await admin
      .from("notifications")
      .select("id, user_id, title")
      .eq("event_key", "comms.mention")
      .eq("href", href)
      .eq("actor_id", senderId)
      .is("read_at", null)
      .in("user_id", mentioned);
    const open = new Map<string, { id: string; title: string }>();
    for (const row of (openRows ?? []) as { id: string; user_id: string; title: string }[]) {
      if (!open.has(row.user_id)) open.set(row.user_id, row);
    }
    await Promise.all(
      [...open.values()].map((row) =>
        admin
          .from("notifications")
          .update({ title: `${who} mentioned you ${mentionCount(row.title) + 1} times`, created_at: new Date().toISOString() })
          .eq("id", row.id),
      ),
    );
    fresh = mentioned.filter((u) => !open.has(u));
  }
  if (fresh.length > 0) {
    await notify(
      "comms.mention",
      { userIds: fresh },
      { title: `${who} mentioned you`, body: where, href, type: "info" },
      { dedupeKey: messageId, actorId: senderId, fallbackToAdmins: false },
    );
  }

  if (!args.isNewMessage) return;

  // A channel alerts only those who chose "All new posts"; a DM or group,
  // everyone who has not muted it.
  const channel = conv.kind === "channel";
  const event = channel ? "comms.channel_post" : "comms.direct_message";
  let recipients = members
    .filter((m) => m.user_id !== senderId && !mentioned.includes(m.user_id))
    .filter((m) => (channel ? m.notify_level === "all" : !m.muted))
    .map((m) => m.user_id);
  if (recipients.length === 0) return;
  // NOT BEFORE 0942. Until it runs, every channel member is still on "all" (the
  // old default that meant "mentions only"), so this would push every post to
  // every member. 0942 seeds the event's settings row; no row, no channel posts.
  if (channel && !(await channelPostsLive())) return;

  // Collapse: skip anyone still holding an unread alert for this conversation.
  // Other people's notification rows are not readable as the sender, so this
  // one read is the service role's — it reads ids only, and only to skip.
  const { data: open } = await createAdminClient()
    .from("notifications")
    .select("user_id")
    .eq("event_key", event)
    .eq("href", href)
    .is("read_at", null)
    .in("user_id", recipients);
  const waiting = new Set(((open ?? []) as { user_id: string }[]).map((r) => r.user_id));
  const alert = {
    title: conv.kind === "direct" ? `New message from ${who}` : `${who} ${where}`,
    body: conv.kind === "direct" ? "Direct message" : "New message",
    href,
    type: "info" as const,
  };
  // ONE POP-UP PER CHAT ON THE PHONE, AND IT RINGS FOR EVERY MESSAGE (2026-12-02).
  // Those still holding an unread alert get no second row (the bell stays one per
  // chat) but their phone buzzes again: `pushAgain` replaces the chat's pop-up.
  const tag = `comms:${conversationId}`;
  const again = recipients.filter((u) => waiting.has(u));
  recipients = recipients.filter((u) => !waiting.has(u));
  await Promise.all([
    again.length ? pushAgain(event, again, alert, { tag, actorId: senderId }) : Promise.resolve(),
    recipients.length
      ? notify(event, { userIds: recipients }, alert, { dedupeKey: messageId, actorId: senderId, fallbackToAdmins: false, pushTag: tag })
      : Promise.resolve(),
  ]);
}

/** 0942 applied? Its seed row for comms.channel_post is the sign. Cached per server instance once true. */
let channelPostsReady = false;
async function channelPostsLive(): Promise<boolean> {
  if (channelPostsReady) return true;
  const { data } = await createAdminClient()
    .from("notification_event_settings")
    .select("event_key")
    .eq("event_key", "comms.channel_post")
    .maybeSingle();
  channelPostsReady = !!data;
  return channelPostsReady;
}

/** "X mentioned you" → 1, "X mentioned you 3 times" → 3. */
function mentionCount(title: string): number {
  const m = / mentioned you (\d+) times$/.exec(title);
  return m ? Number(m[1]) : 1;
}
