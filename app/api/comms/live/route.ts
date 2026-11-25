import { NextResponse, type NextRequest } from "next/server";
import { getMessages, getMessagesByIds, listMyConversations } from "@/lib/comms/service";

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
