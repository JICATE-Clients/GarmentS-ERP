"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { writeAudit } from "@/lib/audit";
import { commErrorText } from "./types";
import { discoverChannels, sidebarChannels } from "./channel-service";
import { isCommsMissing } from "./service";
import { CHANNEL_PHOTO_BUCKET } from "./photos";
import {
  discoverInput,
  prefsInput,
  transferInput,
  updateChannelInput,
  type DiscoverInput,
  type DiscoveredChannel,
  type PrefsInput,
  type SidebarChannel,
  type TransferInput,
  type UpdateChannelInput,
} from "./channels";

/**
 * Channel writes (0751). THE GUARD IS THE RPC: each calls `comm_channel_can()`
 * for the caller from `auth.uid()`, so a request built around this file is
 * refused by Postgres the same way. This file adds Zod at the door, a sentence
 * instead of a driver message, the audit row, and the revalidation.
 *
 * Every structural change also tells the sidebar to re-read (`changed` on the
 * result; the client fires `comms:channels-changed`), because the sidebar
 * lives in the app shell, outside the routes `revalidatePath` re-renders.
 */

type Fail = { ok: false; error: string };
type Ok = { ok: true; changed?: boolean };

function fail(error: string): Fail {
  return { ok: false, error };
}

function revHub(): void {
  revalidatePath("/comms", "layout");
}

export async function updateChannel(input: UpdateChannelInput): Promise<Ok | Fail> {
  const parsed = updateChannelInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the channel details.");
  const d = parsed.data;
  const s = await createClient();
  const { error } = await s.rpc("comm_update_channel", {
    p_conv: d.conversation_id,
    p_name: d.name,
    p_description: d.description,
    p_topic: d.topic,
  });
  if (error) return fail(commErrorText(error, "The channel could not be saved."));
  await writeAudit({
    action: "comm.channel_updated",
    entityType: "comm_conversation",
    entityId: d.conversation_id,
    metadata: { name: d.name },
  });
  revHub();
  return { ok: true, changed: true };
}

const PHOTO_KEY_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/i;

/**
 * 0839: set (a key the browser just uploaded) or clear (null) a channel's
 * photo. The RPC checks who may and that the key is under this channel's own
 * folder; the PREVIOUS photo's bytes are then removed with the service role,
 * since the bucket has no delete policy (same rule as comm-files).
 */
export async function setChannelPhoto(conversationId: string, path: string | null): Promise<Ok | Fail> {
  if (typeof conversationId !== "string" || !/^[0-9a-f-]{36}$/i.test(conversationId)) return fail("That channel was not found.");
  if (path !== null && (typeof path !== "string" || !PHOTO_KEY_RE.test(path))) return fail("That photo could not be used.");
  const s = await createClient();
  const { data, error } = await s.rpc("comm_set_channel_photo", { p_conv: conversationId, p_path: path });
  if (error) return fail(commErrorText(error, "The photo could not be saved."));
  const previous = typeof data === "string" && data ? data : null;
  if (previous) {
    // A leftover file costs storage, not correctness: never fail the save over it.
    await createAdminClient().storage.from(CHANNEL_PHOTO_BUCKET).remove([previous]).catch(() => undefined);
  }
  await writeAudit({
    action: path ? "comm.channel_photo_set" : "comm.channel_photo_removed",
    entityType: "comm_conversation",
    entityId: conversationId,
    metadata: {},
  });
  revHub();
  return { ok: true, changed: true };
}

export async function setChannelArchived(conversationId: string, archived: boolean): Promise<Ok | Fail> {
  if (typeof archived !== "boolean") return fail("Choose archive or restore.");
  const s = await createClient();
  const { data, error } = await s.rpc("comm_set_channel_archived", { p_conv: conversationId, p_archived: archived });
  if (error) return fail(commErrorText(error, archived ? "The channel could not be archived." : "The channel could not be restored."));
  const changed = data === true;
  if (changed) {
    await writeAudit({
      action: archived ? "comm.archived" : "comm.unarchived",
      entityType: "comm_conversation",
      entityId: conversationId,
    });
    revHub();
  }
  return { ok: true, changed };
}

/**
 * 0851: make a channel public (everyone in the company is added) or private.
 * 0854: making it private takes out everyone not in `keep` (the caller always
 * stays, as an owner); leaving `keep` out keeps every member. Owner only — the
 * RPC decides.
 */
export async function setChannelVisibility(
  conversationId: string,
  visibility: "public" | "private",
  keep?: string[],
): Promise<Ok | Fail> {
  if (visibility !== "public" && visibility !== "private") return fail("Choose public or private.");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (keep && !keep.every((id) => uuid.test(id))) return fail("Pick the people who stay again.");
  const s = await createClient();
  const { data, error } = await s.rpc("comm_set_channel_visibility", {
    p_conv: conversationId,
    p_visibility: visibility,
    p_keep: visibility === "private" && keep ? keep : null,
  });
  if (error) return fail(commErrorText(error, "Who can see the channel could not be changed."));
  const changed = data === true;
  if (changed) {
    await writeAudit({
      action: visibility === "public" ? "comm.channel_made_public" : "comm.channel_made_private",
      entityType: "comm_conversation",
      entityId: conversationId,
      metadata: visibility === "private" && keep ? { visibility, kept: keep.length } : { visibility },
    });
    revHub();
  }
  return { ok: true, changed };
}

/**
 * 0855: on a channel that is already private, take out everyone the owner did
 * not tick (the caller always stays, as an owner). Returns how many left.
 */
export async function keepOnlyChannelMembers(conversationId: string, keep: string[]): Promise<(Ok & { removed: number }) | Fail> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!keep.every((id) => uuid.test(id))) return fail("Pick the people who stay again.");
  const s = await createClient();
  const { data, error } = await s.rpc("comm_keep_only_members", { p_conv: conversationId, p_keep: keep });
  if (error) return fail(commErrorText(error, "The members could not be changed."));
  const removed = typeof data === "number" ? data : 0;
  if (removed > 0) {
    await writeAudit({
      action: "comm.channel_members_trimmed",
      entityType: "comm_conversation",
      entityId: conversationId,
      metadata: { kept: keep.length, removed },
    });
    revHub();
  }
  return { ok: true, removed };
}

export async function transferChannelOwnership(input: TransferInput): Promise<Ok | Fail> {
  const parsed = transferInput.safeParse(input);
  if (!parsed.success) return fail("Pick the new owner.");
  const d = parsed.data;
  const s = await createClient();
  const { error } = await s.rpc("comm_transfer_channel_ownership", {
    p_conv: d.conversation_id,
    p_to: d.to_user_id,
    p_step_down_to: d.step_down_to,
  });
  if (error) return fail(commErrorText(error, "Ownership could not be transferred."));
  await writeAudit({
    action: "comm.ownership_transferred",
    entityType: "comm_conversation",
    entityId: d.conversation_id,
    metadata: { to: d.to_user_id, step_down_to: d.step_down_to },
  });
  revHub();
  return { ok: true, changed: true };
}

/** Pin / unpin and the notification level — the caller's own, nobody else's. */
export async function setConversationPrefs(input: PrefsInput): Promise<Ok | Fail> {
  const parsed = prefsInput.safeParse(input);
  if (!parsed.success) return fail("Unknown preference.");
  const d = parsed.data;
  const s = await createClient();
  const { error } = await s.rpc("comm_set_conversation_prefs", {
    p_conv: d.conversation_id,
    p_pinned: d.pinned,
    p_notify_level: d.notify_level,
  });
  if (error) return fail(commErrorText(error, "Your preference could not be saved."));
  revHub();
  return { ok: true, changed: true };
}

/** Discovery for the browser's debounced search and "Load more". */
export async function findChannels(
  input: DiscoverInput,
): Promise<{ ok: true; rows: DiscoveredChannel[]; total: number } | Fail> {
  const parsed = discoverInput.safeParse(input);
  if (!parsed.success) return fail("Check the search.");
  try {
    const r = await discoverChannels(parsed.data.q, parsed.data.scope, parsed.data.offset);
    return { ok: true, ...r };
  } catch {
    return fail("Channels could not be loaded.");
  }
}

/** The sidebar's list, re-read after a join / leave / pin / archive. */
export async function loadSidebarChannels(): Promise<{ ok: true; rows: SidebarChannel[] } | Fail> {
  try {
    return { ok: true, rows: await sidebarChannels() };
  } catch (e) {
    // Before 0751 is applied the list cannot exist; say what fixes it.
    if (isCommsMissing(e)) return fail("Channels need migration 0751.");
    return fail("Your channels could not be loaded.");
  }
}
