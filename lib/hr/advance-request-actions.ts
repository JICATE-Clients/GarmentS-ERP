"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getRunForSubject } from "@/lib/approvals/service";
import { notifyCurrentApprovers } from "@/lib/approvals/notify";
import { WORKFLOWS } from "@/lib/approvals/workflows";
import { splitPersonKey } from "./timeoff-types";

/**
 * HR ▸ Pay ▸ Advance Requests (0936). Asking and withdrawing go through the two
 * SECURITY DEFINER functions; deciding and "Send to …" reuse the Time Off ladder's
 * own actions (decideTimeoff / forwardTimeoff, kind "advance").
 */

type R = { ok: true; id?: string } | { ok: false; error: string };
const bad = (error: string): R => ({ ok: false, error });

function dbMessage(e: { message?: string; code?: string } | null, fallback: string): string {
  if (!e) return fallback;
  if (e.code === "42501") return e.message || "You are not allowed to do that";
  return e.message || fallback;
}

function revalidateAdvances(): void {
  revalidatePath("/hr/advance-requests");
  revalidatePath("/hr/advances");
}

export async function requestAdvance(payload: {
  person: string;
  loan_type_id: string;
  amount: number;
  instalments: number;
  recover_from: string; // YYYY-MM
  reason: string;
}): Promise<R> {
  if (!payload.person) return bad("Pick the person");
  if (!(payload.amount > 0)) return bad("Enter the amount");
  if (!(payload.instalments >= 1)) return bad("Repay over at least 1 month");
  if (!payload.reason.trim()) return bad("Say what the advance is for");
  const who = splitPersonKey(payload.person);
  const s = await createClient();
  const { data, error } = await s.rpc("hr_advance_request", {
    p_staff: who.staff_id,
    p_worker: who.worker_id,
    p_loan_type: payload.loan_type_id || null,
    p_amount: payload.amount,
    p_instalments: Math.round(payload.instalments),
    p_recover_from: payload.recover_from ? `${payload.recover_from}-01` : null,
    p_reason: payload.reason,
  });
  if (error) return bad(dbMessage(error, "Could not send the request"));
  const id = data as string;
  // Tell whoever has step 1 (the HOD, or the HR Manager when there is none).
  after(async () => {
    const run = await getRunForSubject(WORKFLOWS.hr_advance_request.subjectTable, id).catch(() => null);
    if (run) await notifyCurrentApprovers(run.id, { reason: "started" });
  });
  revalidateAdvances();
  return { ok: true, id };
}

export async function withdrawAdvance(id: string, reason: string): Promise<R> {
  if (!reason.trim()) return bad("Say why it is being withdrawn");
  const s = await createClient();
  const { error } = await s.rpc("hr_advance_withdraw", { p_id: id, p_reason: reason });
  if (error) return bad(dbMessage(error, "Could not withdraw"));
  revalidateAdvances();
  return { ok: true };
}
