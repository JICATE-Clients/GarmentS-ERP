import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/auth/server";
import { getMentionTotal } from "@/lib/comms/service";

/**
 * Pulse's unread total for the signed-in person — what the installed app puts
 * on its icon (user 2026-11-19, artifact "Raagam App Badge"). Read by
 * `components/pwa/app-badge.tsx` while a tab is open, and by the service
 * worker (`app/sw.ts`) when a Pulse push arrives with the app closed. A
 * service worker cannot call a server action, hence a route.
 *
 * Since 2026-11-19 it is the caller's unread @MENTIONS only (`getMentionTotal`,
 * user: "mention pandra message count mattum kattanum") — every chat, muted or
 * archived included. The chat list still shows each chat's full unread count.
 *
 * `count: null` means "unknown" — Pulse not installed, no access, a failed
 * read — and the caller clears the badge rather than show a wrong one.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getAppUser();
  if (!user) return NextResponse.json({ count: null }, { status: 401, headers: { "cache-control": "no-store" } });
  let count: number | null = null;
  try {
    count = await getMentionTotal();
  } catch {
    count = null;
  }
  return NextResponse.json({ count }, { headers: { "cache-control": "no-store" } });
}
