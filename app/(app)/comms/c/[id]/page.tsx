import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/server";
import { getConversation, getMessages } from "@/lib/comms/service";
import { channelAbilities } from "@/lib/comms/channel-service";
import type { ChannelAbilities } from "@/lib/comms/channels";
import { ConversationView } from "@/components/comms/conversation-view";

/**
 * One conversation. `getConversation` reads through RLS, so an id the caller
 * may not see — a private channel, someone else's DM, a guessed uuid — comes
 * back null and renders not-found, indistinguishable from an id that does not
 * exist (spec §10: guessed IDs and direct URLs).
 *
 * `key={id}` on the view: switching conversations remounts it, so no state —
 * pending sends, an open thread, a scroll position — leaks from one into the next.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ConversationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /** 0762: ?m=<message> opens AT that message; ?t=<thread parent> opens its thread. */
  searchParams: Promise<{ m?: string; t?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const focus = sp.m && UUID.test(sp.m) ? { messageId: sp.m, threadParentId: sp.t && UUID.test(sp.t) ? sp.t : null } : null;
  // ONE TRIP, NOT TWO (2026-11-24, artifact "Make Pulse fast", change 3): the
  // messages used to wait for the conversation. Both read through RLS, so an id
  // the caller may not see gives null + no messages, and still renders
  // not-found below; nothing is shown before that check.
  // A channel's settings are drawn from what the caller may do (0751). Started
  // WITH the other reads rather than after them (2026-11-30, "Pulse speed": one
  // trip off every channel open) — it is an RLS-scoped RPC that answers
  // NO_ABILITIES for a chat that is not a channel, so starting it before we
  // know the kind reveals nothing. Its answer is used only for a channel, and a
  // failed read falls back to the older details sheet.
  const [user, conversation, page, channelAb] = await Promise.all([
    requirePermission("communication", "view"),
    getConversation(id),
    getMessages(id),
    channelAbilities(id).catch((): ChannelAbilities | null => null),
  ]);
  if (!conversation) notFound();
  const abilities = conversation.kind === "channel" ? channelAb : null;
  return (
    <ConversationView
      key={id}
      conversation={conversation}
      initialPage={page}
      meId={user.id}
      abilities={abilities}
      focus={focus}
    />
  );
}
