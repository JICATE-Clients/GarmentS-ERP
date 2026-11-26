"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAppUser } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";

/**
 * The "Can create channels & sections" switch (0874, user 2026-11-20). Super
 * Admin only — checked here for a clear message, and again by
 * `comm_set_channel_creator`, which is the guard.
 */
export async function setChannelCreator(userId: string, on: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await getAppUser();
  if (!me?.realIsSuperAdmin) return { ok: false, error: "Only a Super Admin can change who may create channels." };
  const s = await createClient();
  const { error } = await s.rpc("comm_set_channel_creator", { p_user: userId, p_on: on });
  if (error) {
    if (/comm_set_channel_creator|PGRST202|42883/.test(`${error.code} ${error.message}`)) {
      return { ok: false, error: "Migration 0874 is not applied yet — the switch cannot be saved." };
    }
    return { ok: false, error: error.message };
  }
  await writeAudit({
    action: on ? "comm.channel_creator_granted" : "comm.channel_creator_revoked",
    entityType: "profile",
    entityId: userId,
    metadata: {},
  });
  revalidatePath("/admin/users");
  revalidatePath("/comms", "layout");
  return { ok: true };
}
