"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";
import { knitBinValuesProblem } from "./knit-bin-split";
import type { KnitFabricBinInput, KnitQcAction, KnitQcDecision } from "./knitting-qc-types";

/**
 * KNITTING ▸ PENDING QC writes (0882). One call to `knitting_qc_decide`, which posts the
 * stock into the bins (Passed) or raises the Rejection / Replacement DC and reopens the
 * order's balance (Failed) in one transaction. The screen's checks are repeated here because
 * a server action is reachable without the screen; the function stays the guard.
 */
type Result = { ok: true } | { ok: false; error: string };

function revalidateKnitQc() {
  revalidatePath("/process/knitting-qc-pending");
  revalidatePath("/process/knitting-receipts");
  revalidatePath("/process/knitting-hub");
  revalidatePath("/process");
  revalidatePath("/stores");
}

async function lineOf(id: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("knitting_receipt_fabrics")
    .select("id, receipt_id, rolls, net_kg, qc_status")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not read the fabric line: ${error.message}`);
  return data as { id: string; receipt_id: string; rolls: number | null; net_kg: number | string; qc_status: string } | null;
}

async function decide(id: string, decision: KnitQcDecision): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("knitting_qc_decide", { p_receipt_fabric_id: id, p_decision: decision });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** PASS: the whole line into the bins chosen (one bin, or a split that holds it exactly). */
export async function passKnitQc(lineId: string, d: { store_id: string; bins: KnitFabricBinInput[] }): Promise<Result> {
  if (!(await can("stores", "edit"))) return { ok: false, error: "Forbidden" };
  if (!d.store_id) return { ok: false, error: "Pick the store" };
  const line = await lineOf(lineId);
  if (!line) return { ok: false, error: "That fabric line no longer exists" };
  if (line.qc_status !== "pending") return { ok: false, error: "That line has already been decided" };
  const problem = knitBinValuesProblem(d.bins, Number(line.net_kg) || 0, line.rolls);
  if (problem) return { ok: false, error: problem };

  const single = d.bins.length === 1;
  const res = await decide(lineId, {
    status: "passed",
    store_id: d.store_id,
    bin_id: single ? d.bins[0].bin_id : null,
    bins: single ? [] : d.bins,
  });
  if (!res.ok) return res;
  await writeAudit({
    action: "knitting_receipt.qc_passed",
    entityType: "knitting_receipt",
    entityId: line.receipt_id,
    metadata: { receipt_fabric_id: lineId, store_id: d.store_id, bins: d.bins },
  });
  revalidateKnitQc();
  return { ok: true };
}

/** FAIL: the whole line back on a Rejection or Replacement DC. */
export async function failKnitQc(lineId: string, d: { action: KnitQcAction; reason: string }): Promise<Result> {
  if (!(await can("stores", "edit"))) return { ok: false, error: "Forbidden" };
  const reason = d.reason?.trim().toUpperCase();
  if (!reason) return { ok: false, error: "A reason is required for a failed line" };
  if (d.action !== "rejection" && d.action !== "replacement") return { ok: false, error: "Choose Rejection or Replacement" };
  const line = await lineOf(lineId);
  if (!line) return { ok: false, error: "That fabric line no longer exists" };
  if (line.qc_status !== "pending") return { ok: false, error: "That line has already been decided" };

  const res = await decide(lineId, { status: "failed", action: d.action, reason });
  if (!res.ok) return res;
  await writeAudit({
    action: "knitting_receipt.qc_failed",
    entityType: "knitting_receipt",
    entityId: line.receipt_id,
    metadata: { receipt_fabric_id: lineId, action: d.action, reason },
  });
  revalidateKnitQc();
  return { ok: true };
}
