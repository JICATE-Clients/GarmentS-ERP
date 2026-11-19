import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/auth/server";
import { markRead } from "@/lib/comms/actions";

/**
 * "Mark as read" on a Pulse pop-up (user 2026-11-19, artifact "Raagam App
 * Badge"). The service worker (`app/sw.ts`) posts the chat here when that
 * button is pressed, so the chat is read without opening the app. A service
 * worker cannot call a server action, hence a route.
 *
 * It is the same `comm_mark_read` a visit to the chat makes: the database
 * decides whether the caller is in that conversation, and 0871 carries the new
 * read marker to the person's other devices, which lowers the badge there too.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  const user = await getAppUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  let body: { conversationId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const id = body.conversationId;
  if (typeof id !== "string" || !UUID_RE.test(id)) return NextResponse.json({ ok: false }, { status: 400 });
  const r = await markRead(id, null);
  return NextResponse.json({ ok: r.ok }, { status: r.ok ? 200 : 400 });
}
