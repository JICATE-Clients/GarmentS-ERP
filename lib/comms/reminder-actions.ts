"use server";

import { revalidatePath } from "next/cache";
import { getAppUser } from "@/lib/auth/server";
import { allow } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";

type Result = { ok: true } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The migration has not been applied yet: say so, never a raw schema error. */
const NOT_INSTALLED = new Set(["PGRST202", "PGRST205", "42883", "42P01"]);

function failure(error: { code?: string | null; message: string }, fallback: string): Result {
  if (error.code && NOT_INSTALLED.has(error.code)) return { ok: false, error: "Reminders are not switched on yet." };
  // These two are the sentences the database wrote for the person.
  if (error.code === "22023" || error.code === "42501") return { ok: false, error: error.message };
  return { ok: false, error: fallback };
}

async function signedIn(): Promise<Result | null> {
  const me = await getAppUser();
  if (!me) return { ok: false, error: "You are signed out." };
  if (!allow(`comm-remind:${me.id}`, 60, 10_000)) return { ok: false, error: "That was too fast. Wait a moment." };
  return null;
}

/** Set, move or snooze a reminder (0934). The function re-checks the message. */
export async function setReminder(messageId: string, at: string): Promise<Result> {
  if (typeof messageId !== "string" || !UUID_RE.test(messageId)) return { ok: false, error: "That message could not be found." };
  if (typeof at !== "string" || isNaN(Date.parse(at))) return { ok: false, error: "Pick a time in the future." };
  const blocked = await signedIn();
  if (blocked) return blocked;
  const s = await createClient();
  const { error } = await s.rpc("comm_set_reminder", { p_message: messageId, p_at: new Date(at).toISOString() });
  if (error) return failure(error, "The reminder could not be set. Try again.");
  revalidatePath("/comms/reminders");
  return { ok: true };
}

export async function finishReminder(id: string): Promise<Result> {
  if (typeof id !== "string" || !UUID_RE.test(id)) return { ok: false, error: "That reminder could not be found." };
  const blocked = await signedIn();
  if (blocked) return blocked;
  const s = await createClient();
  const { error } = await s.rpc("comm_finish_reminder", { p_id: id });
  if (error) return failure(error, "The reminder could not be marked done. Try again.");
  revalidatePath("/comms/reminders");
  return { ok: true };
}

export async function deleteReminder(id: string): Promise<Result> {
  if (typeof id !== "string" || !UUID_RE.test(id)) return { ok: false, error: "That reminder could not be found." };
  const blocked = await signedIn();
  if (blocked) return blocked;
  const s = await createClient();
  const { error } = await s.rpc("comm_delete_reminder", { p_id: id });
  if (error) return failure(error, "The reminder could not be deleted. Try again.");
  revalidatePath("/comms/reminders");
  return { ok: true };
}
