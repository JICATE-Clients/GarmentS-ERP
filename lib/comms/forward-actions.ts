"use server";

import { createHash } from "node:crypto";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getAppUser } from "@/lib/auth/server";
import { allow } from "@/lib/rate-limit";
import { sendMessage } from "./actions";
import { cardKind } from "./cards";
import { copyAttachments, type StoredAttachment } from "./copy-attachments";
import { listMyConversations } from "./service";
import { MESSAGE_MAX, type ConversationKind, type Visibility } from "./types";

/**
 * FORWARD A PHOTO (0812; user 2026-11-05, the "forward an image" board).
 *
 * A forward is an ordinary send whose photos were copied, not uploaded:
 *
 *   1. the SOURCE is read with the caller's client, so RLS decides whether
 *      they may see the message at all — and only its images are taken;
 *   2. each target must be one of the caller's own, open conversations
 *      (comm_my_conversations), checked BEFORE any byte is copied;
 *   3. the bytes are copied with the service role to a NEW key in the target's
 *      folder — never shared, because comm_attachments.storage_path is unique
 *      and deleting the original removes its bytes (deleteMessage);
 *   4. the copy gets its comm_upload_checks row (its source was inspected when
 *      it was first attached, and the type and size are storage's own), and
 *      sendMessage sends it — the same RPC, the same rules, as a typed message;
 *   5. comm_mark_forwarded labels the new message.
 *
 * A failure at one target does not undo the others; the result says how many
 * landed. A copy whose send did not land is removed on the spot.
 *
 * ANY MESSAGE, NOT ONLY PHOTOS (user 2026-11-20, artifact "Pulse – Forward any
 * message"): the text and EVERY file go, copied the same way. The note the
 * forwarder types goes above the forwarded text, in the one message. A poll or
 * event card is refused — its votes and answers belong to the chat it is in.
 *
 * SEVERAL AT ONCE (user 2026-11-20, artifact "Pulse – Select messages"): the
 * ticked messages arrive in each chat as separate "Forwarded" messages, oldest
 * first, the note on the first. One call, so the rate limit counts one forward.
 */

const MAX_TARGETS = 10;
/** How many ticked messages one forward may carry. */
const MAX_FORWARD_MESSAGES = 30;
const uuid = z.string().uuid();
const forwardInput = z.object({
  message_ids: z.array(uuid).min(1).max(MAX_FORWARD_MESSAGES),
  targets: z
    .array(z.object({ conversation_id: uuid, client_id: uuid }))
    .min(1)
    .max(MAX_TARGETS),
  caption: z.string().max(MESSAGE_MAX).nullable().default(null),
});
export type ForwardInput = z.input<typeof forwardInput>;

export type ForwardTarget = {
  id: string;
  kind: ConversationKind;
  title: string;
  other_user_id: string | null;
  visibility: Visibility;
  last_message_at: string | null;
};

type Fail = { ok: false; error: string };

/** Where the caller may forward to: their own conversations, newest first, closed channels left out. */
export async function forwardTargets(): Promise<{ ok: true; targets: ForwardTarget[] } | Fail> {
  const me = await getAppUser();
  if (!me) return { ok: false, error: "You are signed out." };
  try {
    const rows = await listMyConversations();
    return {
      ok: true,
      targets: rows
        .filter((c) => !c.is_archived)
        .map((c) => ({
          id: c.id,
          kind: c.kind,
          title: c.title,
          other_user_id: c.other_user_id,
          visibility: c.visibility,
          last_message_at: c.last_message_at,
        })),
    };
  } catch {
    return { ok: false, error: "Your chats could not be loaded." };
  }
}

/** The same forward of the same message gives the same id, so a retry never posts it twice. */
function stepId(clientId: string, sourceId: string): string {
  const h = createHash("sha256").update(`${clientId}:${sourceId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function forwardMessage(
  input: ForwardInput,
): Promise<{ ok: true; sent: number; failed: string[]; error: string | null } | Fail> {
  const parsed = forwardInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That forward could not be read." };
  const d = parsed.data;
  const me = await getAppUser();
  if (!me) return { ok: false, error: "You are signed out." };
  if (!allow(`comm-forward:${me.id}`, 10, 60_000)) return { ok: false, error: "You are forwarding too fast. Wait a moment." };

  // 1. The sources, as the caller sees them, oldest first.
  type Source = {
    id: string;
    body: string | null;
    created_at: string;
    deleted_at: string | null;
    comm_attachments: StoredAttachment[] | null;
  };
  const s = await createClient();
  const ids = [...new Set(d.message_ids)];
  const { data: rows, error: msgErr } = await s
    .from("comm_messages")
    .select("id, body, created_at, deleted_at, comm_attachments!message_id(file_name, storage_path, mime_type, size_bytes)")
    .in("id", ids);
  if (msgErr) return { ok: false, error: "Those messages could not be read." };
  const sources = ((rows ?? []) as unknown as Source[]).sort(
    (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  );
  if (sources.length !== ids.length) return { ok: false, error: ids.length === 1 ? "That message could not be found." : "Some of those messages could not be found." };
  if (sources.some((m) => m.deleted_at)) return { ok: false, error: ids.length === 1 ? "That message was deleted." : "One of those messages was deleted." };
  if (sources.some((m) => cardKind(m.body))) return { ok: false, error: "A poll or an event cannot be forwarded." };
  const items = sources.map((m) => ({
    id: m.id,
    text: m.body && m.body.trim() ? m.body : null,
    files: m.comm_attachments ?? [],
  }));
  if (items.some((it) => !it.text && it.files.length === 0)) return { ok: false, error: "That message has nothing to forward." };

  // 2. Every target is one of the caller's own open chats.
  const mine = await forwardTargets();
  if (!mine.ok) return mine;
  const open = new Set(mine.targets.map((t) => t.id));
  const targets = [...new Map(d.targets.map((t) => [t.conversation_id, t])).values()];
  if (targets.some((t) => !open.has(t.conversation_id))) {
    return { ok: false, error: "You can forward only to chats you are in." };
  }

  // The note rides on the first message.
  const caption = d.caption && d.caption.trim() ? d.caption.trim() : null;
  const bodies = items.map((it, i) => [i === 0 ? caption : null, it.text].filter(Boolean).join("\n\n") || null);
  if ((bodies[0]?.length ?? 0) > MESSAGE_MAX) return { ok: false, error: "The note and the message together are too long. Shorten the note." };
  const failed: string[] = [];
  let lastError: string | null = null;

  for (const t of targets) {
    let whole = true;
    for (let i = 0; i < items.length; i++) {
      // 3–4. Copy each file to a fresh key in the target's folder and check it in.
      const { ok: copied, copies, drop } = await copyAttachments(items[i].files, t.conversation_id, me.id);
      if (!copied) {
        lastError = "A file could not be copied. Try again.";
        whole = false;
        break;
      }
      const clientId = stepId(t.client_id, items[i].id);
      const r = await sendMessage({ conversation_id: t.conversation_id, client_id: clientId, body: bodies[i], attachments: copies, forwarded: true });
      if (!r.ok) {
        await drop();
        lastError = r.error;
        whole = false;
        break;
      }
      // A replay of a forward that already landed: these copies are surplus.
      if (!r.created) await drop();
      // 5. The label. Before 0812 is applied the function is missing; the
      // message has still been forwarded, it simply is not labelled.
      else await s.rpc("comm_mark_forwarded", { p_message: r.id });
    }
    if (!whole) failed.push(t.conversation_id);
  }

  return { ok: true, sent: targets.length - failed.length, failed, error: lastError };
}
