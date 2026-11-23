"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getAppUser } from "@/lib/auth/server";
import { sendMessage } from "./actions";
import { copyAttachments, type StoredAttachment } from "./copy-attachments";
import { MESSAGE_MAX, type SendResult } from "./types";

/**
 * A THREAD REPLY "ALSO SENT" TO THE CHAT CARRIES ITS FILES (user 2026-11-20,
 * artifact "Pulse – Thread files to channel": "thread la files images share
 * panna also send in channel kudutha image and files katta mattikuthu").
 *
 * Since 2026-11-14 the copy in the chat was the reply's TEXT only, because the
 * two messages would have shared one stored file and deleting either removed it
 * from both. So a photo stayed in the thread, and a photo-only reply never
 * reached the chat at all. Now the copy is sent with the reply's files COPIED
 * (copyAttachments — the same way Forward copies a photo), so each message owns
 * its own bytes and either can be deleted alone.
 *
 * The reply is read with the caller's client, so RLS decides; it must be the
 * caller's own, live, inside a thread of `conversation_id`. Its stored files
 * are what is copied — never paths the browser names.
 */
const uuid = z.string().uuid();
const input = z.object({
  reply_id: uuid,
  conversation_id: uuid,
  client_id: uuid,
  body: z.string().max(MESSAGE_MAX).nullable(),
});

export async function sendThreadCopy(raw: z.input<typeof input>): Promise<SendResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That message could not be read." };
  const d = parsed.data;
  const me = await getAppUser();
  if (!me) return { ok: false, error: "You are signed out." };

  const s = await createClient();
  const { data, error } = await s
    .from("comm_messages")
    .select("id, author_id, conversation_id, parent_id, deleted_at, comm_attachments!message_id(file_name, storage_path, mime_type, size_bytes)")
    .eq("id", d.reply_id)
    .maybeSingle();
  if (error || !data) return { ok: false, error: "That reply could not be found." };
  const reply = data as unknown as {
    author_id: string | null;
    conversation_id: string;
    parent_id: string | null;
    deleted_at: string | null;
    comm_attachments: StoredAttachment[] | null;
  };
  if (reply.deleted_at || reply.author_id !== me.id || reply.conversation_id !== d.conversation_id || !reply.parent_id) {
    return { ok: false, error: "That reply cannot be sent to the chat." };
  }

  const files = reply.comm_attachments ?? [];
  const { ok: copied, copies, drop } = await copyAttachments(files, d.conversation_id, me.id);
  if (!copied) return { ok: false, error: "A file could not be copied. Try again." };

  const r = await sendMessage({
    conversation_id: d.conversation_id,
    client_id: d.client_id,
    body: d.body,
    parent_id: null,
    // 0872: tied to the reply, so the chat says "replied to a thread".
    thread_reply_id: d.reply_id,
    attachments: copies,
  });
  // Not sent, or a replay of a copy that already landed: these copies are surplus.
  if (!r.ok || !r.created) await drop();
  return r;
}
