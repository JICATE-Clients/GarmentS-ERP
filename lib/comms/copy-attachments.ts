import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { COMM_BUCKET } from "./types";

/** An attachment as stored on a message — the shape `comm_send_message` takes back. */
export type StoredAttachment = { file_name: string; storage_path: string; mime_type: string; size_bytes: number };

/**
 * COPY A MESSAGE'S FILES FOR A SECOND MESSAGE (0812 Forward; 2026-11-20 a
 * thread reply "Also send to # channel").
 *
 * The bytes are copied with the service role to a NEW key in the target
 * conversation's folder — never shared, because comm_attachments.storage_path
 * is unique and deleting either message removes its own bytes (deleteMessage).
 * Each copy gets its comm_upload_checks row (the source was inspected when it
 * was first attached; type and size are storage's own), so `sendMessage` takes
 * it under the same rules as a fresh upload.
 *
 * The CALLER must already have read the source with its own client (RLS) and
 * checked the target is theirs; this only copies. On any failure the copies
 * made so far are removed and `ok` is false. `drop()` removes them later — call
 * it when the send that was to carry them does not land.
 */
export async function copyAttachments(
  source: StoredAttachment[],
  conversationId: string,
  ownerId: string,
): Promise<{ ok: boolean; copies: StoredAttachment[]; drop: () => Promise<void> }> {
  const admin = createAdminClient();
  const copies: StoredAttachment[] = [];
  const drop = async () => {
    if (copies.length === 0) return;
    const paths = copies.map((c) => c.storage_path);
    await admin.storage.from(COMM_BUCKET).remove(paths);
    await admin.from("comm_upload_checks").delete().in("storage_path", paths);
  };
  for (const p of source) {
    const fromMime = p.mime_type.split("/")[1]?.match(/^[a-z0-9]{1,8}/i)?.[0];
    const ext = (p.storage_path.match(/\.([a-z0-9]{1,8})$/i)?.[1] ?? fromMime ?? "bin").toLowerCase();
    const dest = `${conversationId}/${crypto.randomUUID()}.${ext}`;
    const { error: cpErr } = await admin.storage.from(COMM_BUCKET).copy(p.storage_path, dest);
    if (cpErr) {
      await drop();
      return { ok: false, copies: [], drop: async () => {} };
    }
    copies.push({ storage_path: dest, file_name: p.file_name, mime_type: p.mime_type, size_bytes: p.size_bytes });
    const { error: chkErr } = await admin.from("comm_upload_checks").upsert({
      storage_path: dest,
      conversation_id: conversationId,
      owner_id: ownerId,
      mime_type: p.mime_type,
      size_bytes: p.size_bytes,
    });
    if (chkErr) {
      await drop();
      return { ok: false, copies: [], drop: async () => {} };
    }
  }
  return { ok: true, copies, drop };
}
