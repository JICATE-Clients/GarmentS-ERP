import { NextResponse, type NextRequest } from "next/server";
import { getConversation, getMessages, getMessagesByIds, listMyConversations } from "@/lib/comms/service";
import { channelAbilities } from "@/lib/comms/channel-service";
import { getAppUser } from "@/lib/auth/server";
import { hasPermission } from "@/lib/auth/types";

/**
 * PULSE'S READS RUN SIDE BY SIDE (2026-11-25, artifact "Pulse at chat speed",
 * change 5). Next.js runs a tab's server actions ONE AT A TIME, so a new
 * message queued "load messages", "mark read" and "refresh the list" behind
 * one another — three trips of ~0.25 s each, end to end. A GET route is a
 * plain request, and the browser runs those in parallel. Reads only: every
 * write stays a server action. The answers are the actions' own shapes, read
 * by `lib/comms/live-reads.ts`.
 *
 * Not a widened door: the proxy refuses a request with no session, and every
 * row comes through RLS exactly as before — a chat the caller may not read
 * gives no messages, not an error that says it exists.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const op = q.get("op");
  try {
    if (op === "chats") {
      return NextResponse.json({ ok: true, chats: await listMyConversations() }, { headers: NO_STORE });
    }
    const conv = q.get("c") ?? "";
    if (op === "messages") {
      return NextResponse.json({ ok: true, page: await getMessages(conv, q.get("before")) }, { headers: NO_STORE });
    }
    /* ONE CHAT, READY TO DRAW (2026-11-28, "Pulse as fast as Slack"): exactly what the
       chat page reads — the conversation, its latest page and, on a channel, what the
       caller may do there — so Pulse can keep chats in memory ahead of the click
       (lib/comms/chat-cache.ts). Same RLS as the page: a chat the caller may not read
       answers not-found, never "it exists". */
    if (op === "open") {
      if (!UUID.test(conv)) return NextResponse.json({ ok: false, error: "Unknown chat." }, { status: 400, headers: NO_STORE });
      const user = await getAppUser();
      if (!user || !hasPermission(user, "communication", "view")) {
        return NextResponse.json({ ok: false, error: "Not allowed." }, { status: 403, headers: NO_STORE });
      }
      // Abilities start with the other two, as on the chat page (2026-11-30): the RPC
      // answers NO_ABILITIES for a non-channel, and is used only for a channel.
      const [conversation, page, channelAb] = await Promise.all([
        getConversation(conv),
        getMessages(conv, null),
        channelAbilities(conv).catch(() => null),
      ]);
      if (!conversation) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404, headers: NO_STORE });
      const abilities = conversation.kind === "channel" ? channelAb : null;
      return NextResponse.json({ ok: true, conversation, page, abilities, meId: user.id }, { headers: NO_STORE });
    }
    if (op === "byId") {
      const ids = (q.get("ids") ?? "").split(",").filter(Boolean);
      return NextResponse.json({ ok: true, messages: await getMessagesByIds(conv, ids) }, { headers: NO_STORE });
    }
    return NextResponse.json({ ok: false, error: "Unknown read." }, { status: 400, headers: NO_STORE });
  } catch {
    const error =
      op === "chats" ? "The chat list could not be loaded." : op === "byId" ? "Messages could not be refreshed." : "Older messages could not be loaded. Try again.";
    return NextResponse.json({ ok: false, error }, { headers: NO_STORE });
  }
}
