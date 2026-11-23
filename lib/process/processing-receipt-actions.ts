"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";
import { capsTextNullable } from "@/lib/validation/formats";
import { knitBinValuesProblem } from "@/lib/production/knit-bin-split";
import { stagePayloadProblem } from "@/lib/process/processing-receipt-stages";

/**
 * PROCESS ▸ PROCESSING ▸ FABRIC RECEIPT writes (doc/process/processing-multi-stage-plan.md D2 / D4,
 * migration 0922). The general Job Work receipt (`receiveProcessDc`, lib/stores/process-dc-actions.ts)
 * is unchanged; this is the processing receipt, whose lines also carry a chain DC's per-step weights,
 * a QC status and a bin split. One call to `process_receipt_post`, which stays the guard — the checks
 * here repeat the screen's sentences because a server action is reachable without the screen.
 */
type Result = { ok: true; id: string } | { ok: false; error: string };
type Done = { ok: true } | { ok: false; error: string };

const bin = z.object({
  bin_id: z.string().uuid(),
  rolls: z.coerce.number().int().nonnegative().nullable().optional(),
  net_kg: z.coerce.number().positive(),
});
const stage = z.object({
  sno: z.coerce.number().int().positive(),
  received_kg: z.coerce.number().nonnegative(),
  delivered_kg: z.coerce.number().nonnegative(),
});
const receiptLine = z.object({
  dc_line_id: z.string().uuid(),
  output_item_id: z.string().uuid().nullable().optional(),
  received_qty: z.coerce.number().nonnegative(),
  input_used_qty: z.coerce.number().nonnegative(),
  close_balance: z.boolean().default(false),
  store_id: z.string().uuid().nullable().optional(),
  bin_id: z.string().uuid().nullable().optional(),
  lot_no: capsTextNullable(),
  stages: z.array(stage).default([]),
  qc_status: z.enum(["passed", "pending", "failed"]).default("passed"),
  qc_action: z.enum(["rejection", "replacement"]).nullable().optional(),
  qc_reason: capsTextNullable(),
  bins: z.array(bin).default([]),
  /** 0930 FLAT KNIT: pieces and kg per size (Σ kg = received), or the line's pieces when the DC had no sizes. */
  sizes: z
    .array(z.object({ size_id: z.string().uuid().nullable(), pieces: z.coerce.number().int().positive(), net_kg: z.coerce.number().positive() }))
    .default([]),
  pieces: z.coerce.number().int().positive().nullable().optional(),
});
const receiptInput = z.object({
  receipt_date: z.string().min(1, "Pick the receipt date"),
  vendor_dc_no: capsTextNullable(),
  lines: z.array(receiptLine).min(1, "Enter what came back on at least one line"),
});
export type ProcessingReceiptInput = z.input<typeof receiptInput>;

function friendly(message: string): string {
  if (/Insufficient stock/i.test(message)) return "Not enough fabric at the processor for one of the lines — check the Used qty";
  return message;
}

function revalidateProcessing() {
  revalidatePath("/process/processing-receipts");
  revalidatePath("/process/processing-qc-pending");
  revalidatePath("/process/processing-analysis");
  revalidatePath("/process/processing-delivery");
  revalidatePath("/stores/process-orders");
  revalidatePath("/finance/payables");
}

/**
 * How many steps EACH DC line weighs (0 = a single-process DC). 0927: a fabric line's own route — its step
 * rows — else the order's chain, the same rule as `process_line_steps()` in the receipt RPC.
 */
async function lineStepCounts(dcId: string): Promise<{ of: (dcLineId: string) => number } | null> {
  const s = await createClient();
  const { data, error } = await s
    .from("delivery_challans")
    .select("po:process_orders!process_order_id(chain_type, chain:process_order_chain_steps(sno)), lines:dc_line_items(id, process_order_line_id)")
    .eq("id", dcId)
    .maybeSingle();
  if (error || !data) return null;
  type Po = { chain_type: string | null; chain: { sno: number }[] | null };
  const row = data as unknown as { po: Po | Po[] | null; lines: { id: string; process_order_line_id: string | null }[] | null };
  const po = Array.isArray(row.po) ? row.po[0] : row.po;
  if (!po) return null;
  if (po.chain_type !== "multiple") return { of: () => 0 };
  const orderSteps = (po.chain ?? []).length;
  const polOf = new Map((row.lines ?? []).map((l) => [l.id, l.process_order_line_id]));
  const polIds = [...new Set([...polOf.values()].filter((x): x is string => !!x))];
  const own = new Map<string, number>();
  if (polIds.length) {
    const { data: sr } = await s.from("process_order_line_step_rates").select("line_id").in("line_id", polIds);
    for (const r of (sr ?? []) as { line_id: string }[]) own.set(r.line_id, (own.get(r.line_id) ?? 0) + 1);
  }
  return { of: (dcLineId) => own.get(polOf.get(dcLineId) ?? "") ?? orderSteps };
}

export async function receiveProcessingDc(dcId: string, payload: ProcessingReceiptInput): Promise<Result> {
  if (!(await can("stores", "edit"))) return { ok: false, error: "You do not have permission to receive processed fabric" };
  const parsed = receiptInput.safeParse(payload);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const { lines, ...header } = parsed.data;

  const counts = await lineStepCounts(dcId);
  if (counts == null) return { ok: false, error: "That DC is not on a processing delivery in this unit" };
  for (const l of lines) {
    const steps = counts.of(l.dc_line_id);
    if (l.received_qty > 0 && l.qc_status === "passed" && !l.store_id) return { ok: false, error: "Pick a store on every passed line" };
    if (l.qc_status === "failed" && (!l.qc_action || !l.qc_reason)) return { ok: false, error: "A failed line needs Rejection or Replacement and a reason" };
    if (l.bins.length > 0) {
      if (l.qc_status !== "passed") return { ok: false, error: "Only a passed line goes into bins" };
      const problem = knitBinValuesProblem(l.bins, l.received_qty, null);
      if (problem) return { ok: false, error: problem };
    }
    // 0922: a chain line that brought fabric back carries every step; a Close-only line (received 0) may send none.
    if (steps > 0 && l.received_qty > 0) {
      const problem = stagePayloadProblem(l.stages, steps, l.input_used_qty, l.received_qty);
      if (problem) return { ok: false, error: problem };
    }
    if (steps === 0 && l.stages.length > 0) return { ok: false, error: "A single-process DC has no steps to weigh" };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("process_receipt_post", {
    p_dc_id: dcId,
    p_lines: lines.map((l) => ({
      ...l,
      // Pending and Failed put nothing away (0922): no store, no bin, no bill until decided.
      // A store on a pending line is remembered for the QC pass (0922); failed lines go to the Rejection store.
      store_id: l.qc_status === "failed" ? null : l.store_id ?? null,
      bin_id: l.qc_status === "passed" && l.bins.length <= 1 ? l.bin_id ?? null : null,
      qc_action: l.qc_status === "failed" ? l.qc_action : null,
      qc_reason: l.qc_status === "failed" ? l.qc_reason : null,
      bins: l.qc_status === "passed" && l.bins.length > 1 ? l.bins : [],
    })),
    p_header: header,
  });
  if (error) return { ok: false, error: friendly(error.message) };
  const pending = lines.filter((l) => l.received_qty > 0 && l.qc_status === "pending").length;
  const failed = lines.filter((l) => l.received_qty > 0 && l.qc_status === "failed").length;
  await writeAudit({
    action: "processing_receipt.posted",
    entityType: "dc_receipt",
    entityId: String(data),
    metadata: { dc_id: dcId, pending_qc: pending, failed_qc: failed, chain_steps: Math.max(0, ...lines.map((l) => counts.of(l.dc_line_id))) },
  });
  revalidateProcessing();
  return { ok: true, id: String(data) };
}

/* ───────── Processing ▸ Pending QC (0922 `processing_qc_decide`) ───────── */

const passInput = z.object({
  store_id: z.string().uuid({ message: "Pick the store" }),
  bins: z.array(bin).min(1, "Pick a bin"),
});

async function pendingLine(lineId: string) {
  const s = await createClient();
  const { data, error } = await s.from("dc_receipt_lines").select("id, receipt_id, received_qty, qc_status").eq("id", lineId).maybeSingle();
  if (error) throw new Error(`Could not read the receipt line: ${error.message}`);
  return data as { id: string; receipt_id: string; received_qty: number | string; qc_status: string } | null;
}

/** PASS: the whole line into the store and bin(s) chosen — one bin, or a split that holds its kg exactly. */
export async function passProcessingQc(lineId: string, d: z.input<typeof passInput>): Promise<Done> {
  if (!(await can("stores", "edit"))) return { ok: false, error: "You do not have permission to decide QC" };
  const parsed = passInput.safeParse(d);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const line = await pendingLine(lineId);
  if (!line) return { ok: false, error: "That receipt line no longer exists" };
  if (line.qc_status !== "pending") return { ok: false, error: "That line has already been decided" };
  const problem = knitBinValuesProblem(parsed.data.bins, Number(line.received_qty) || 0, null);
  if (problem) return { ok: false, error: problem };

  const single = parsed.data.bins.length === 1;
  const s = await createClient();
  const { error } = await s.rpc("processing_qc_decide", {
    p_receipt_line_id: lineId,
    p_decision: {
      status: "passed",
      store_id: parsed.data.store_id,
      bin_id: single ? parsed.data.bins[0].bin_id : null,
      bins: single ? [] : parsed.data.bins,
    },
  });
  if (error) return { ok: false, error: error.message };
  await writeAudit({
    action: "processing_receipt.qc_passed",
    entityType: "dc_receipt",
    entityId: line.receipt_id,
    metadata: { receipt_line_id: lineId, store_id: parsed.data.store_id, bins: parsed.data.bins },
  });
  revalidateProcessing();
  return { ok: true };
}

/** FAIL: the whole line to the Rejection store and back on a Rejection or Replacement DC. */
export async function failProcessingQc(lineId: string, d: { action: "rejection" | "replacement"; reason: string }): Promise<Done> {
  if (!(await can("stores", "edit"))) return { ok: false, error: "You do not have permission to decide QC" };
  const reason = d.reason?.trim().toUpperCase();
  if (!reason) return { ok: false, error: "A reason is required for a failed line" };
  if (d.action !== "rejection" && d.action !== "replacement") return { ok: false, error: "Choose Rejection or Replacement" };
  const line = await pendingLine(lineId);
  if (!line) return { ok: false, error: "That receipt line no longer exists" };
  if (line.qc_status !== "pending") return { ok: false, error: "That line has already been decided" };

  const s = await createClient();
  const { error } = await s.rpc("processing_qc_decide", {
    p_receipt_line_id: lineId,
    p_decision: { status: "failed", action: d.action, reason },
  });
  if (error) return { ok: false, error: error.message };
  await writeAudit({
    action: "processing_receipt.qc_failed",
    entityType: "dc_receipt",
    entityId: line.receipt_id,
    metadata: { receipt_line_id: lineId, action: d.action, reason },
  });
  revalidateProcessing();
  return { ok: true };
}
