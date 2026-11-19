import { requirePermission } from "@/lib/auth/server";
import { ShareScreen } from "@/components/comms/share-screen";

/**
 * Pulse ▸ Share (/comms/share): "Send to…" for files shared INTO Raagam from
 * another app — WhatsApp, File Manager, Gallery (user 2026-11-19, artifact
 * "Pulse – Share files from WhatsApp and other apps"). The files wait on the
 * phone (lib/comms/share-inbox.ts) until a chat is picked here.
 */
export default async function CommsSharePage() {
  await requirePermission("communication", "view");
  return <ShareScreen />;
}
