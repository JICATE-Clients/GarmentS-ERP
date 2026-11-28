import { requirePermission } from "@/lib/auth/server";
import { isCommsMissing, listMyConversations } from "@/lib/comms/service";
import { CommsNotInstalled } from "@/components/comms/comms-not-installed";
import { DmsView } from "@/components/comms/dms-view";

/**
 * Pulse ▸ DMs (user 2026-11-28, artifact "Pulse DMs and Search", option A):
 * Slack's DMs tab — only the one-to-one chats, newest first. The same read the
 * chat list makes (`cache()` in the service answers both with one RPC), so it
 * shows exactly the direct chats the list does, archived ones left out.
 */
export default async function DmsPage() {
  await requirePermission("communication", "view");
  let chats;
  try {
    chats = await listMyConversations();
  } catch (e) {
    if (isCommsMissing(e)) return <CommsNotInstalled />;
    throw e;
  }
  const dms = chats
    .filter((c) => c.kind === "direct" && !c.archived)
    .sort((a, b) => Date.parse(b.last_message_at ?? b.created_at) - Date.parse(a.last_message_at ?? a.created_at));
  return <DmsView dms={dms} />;
}
