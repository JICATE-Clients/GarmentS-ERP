"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { today } from "@/lib/calendar";
import { completeTaActivity, reopenTaActivity } from "@/lib/ta/worklist-actions";
import { DELAY_REASONS, HUB_SOURCES } from "./engine";
import type { HubOrder } from "./types";

/**
 * The T&A Hub's writes. Each one goes through what already owns the row:
 *
 * - Done / Reopen on the ORDER LADDER → `completeTaActivity` /
 *   `reopenTaActivity` (`lib/ta/worklist-actions.ts`), so a late completion
 *   still demands its attribution (0547) exactly as on the TA Worklist.
 * - Office, approval, fabric and trim rows are completed by their own
 *   documents and screens (triggers, PO/GRN/DC, TA Followup) — the hub links
 *   there instead of offering a second way to tick them.
 * - Delayed (any source) → `order_ta_delays` (0938): revised date, reason,
 *   note. One row per order + source + milestone; marking it again replaces it.
 */

type Result = { ok: true } | { ok: false; error: string };

const PATH = "/orders/ta-hub";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");

/** Load one order's hub — called by the screen when an order is opened. */
export async function loadTaHubOrderAction(amendmentId: string): Promise<{ ok: true; order: HubOrder } | { ok: false; error: string }> {
  if (!z.string().uuid().safeParse(amendmentId).success) return { ok: false, error: "Pick an order first." };
  try {
    const { loadTaHubOrder } = await import("./service");
    return { ok: true, order: await loadTaHubOrder(amendmentId) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not load the T&A." };
  }
}

export async function markTaDone(input: {
  rowId: string;
  date?: string;
  attribution?: "internal_staff" | "buyer_delay" | "material_supplier";
}): Promise<Result> {
  const res = await completeTaActivity(input.rowId, input.date, input.attribution);
  if (res.ok) revalidatePath(PATH);
  return res;
}

export async function reopenTaMilestone(rowId: string): Promise<Result> {
  const res = await reopenTaActivity(rowId);
  if (res.ok) revalidatePath(PATH);
  return res;
}

const delayInput = z.object({
  salesOrderId: z.string().uuid(),
  source: z.enum(HUB_SOURCES as unknown as [string, ...string[]]),
  key: z.string().trim().min(1).max(80),
  planned: isoDate.nullable(),
  revisedDate: isoDate,
  reason: z.enum(DELAY_REASONS as unknown as [string, ...string[]], { message: "Say why it is late" }),
  note: z.string().trim().max(500).optional(),
});

export async function delayTaMilestone(input: z.input<typeof delayInput>): Promise<Result> {
  if (!(await can("orders", "edit"))) return { ok: false, error: "You do not have permission to change order T&A." };
  const parsed = delayInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const v = parsed.data;
  if (v.planned && v.revisedDate <= v.planned) {
    return { ok: false, error: "The revised date must be after the planned date — otherwise it is not a delay." };
  }
  if (v.revisedDate < today()) return { ok: false, error: "The revised date cannot be in the past." };

  const sb = await createClient();
  const { error } = await sb.from("order_ta_delays").upsert(
    {
      sales_order_id: v.salesOrderId,
      source: v.source,
      milestone_key: v.key,
      revised_date: v.revisedDate,
      reason: v.reason,
      note: v.note || null,
    },
    { onConflict: "sales_order_id,source,milestone_key" },
  );
  if (error) return { ok: false, error: error.message };
  revalidatePath(PATH);
  return { ok: true };
}

export async function clearTaDelay(input: { salesOrderId: string; source: string; key: string }): Promise<Result> {
  if (!(await can("orders", "edit"))) return { ok: false, error: "You do not have permission to change order T&A." };
  if (!z.string().uuid().safeParse(input.salesOrderId).success) return { ok: false, error: "No order given" };
  const sb = await createClient();
  const { error } = await sb
    .from("order_ta_delays")
    .delete()
    .eq("sales_order_id", input.salesOrderId)
    .eq("source", input.source)
    .eq("milestone_key", input.key);
  if (error) return { ok: false, error: error.message };
  revalidatePath(PATH);
  return { ok: true };
}

/** Pieces per day for one sewing line (0938). Blank clears it. */
export async function setLineCapacity(lineId: string, pcsPerDay: number | null): Promise<Result> {
  if (!(await can("production", "edit"))) return { ok: false, error: "You do not have permission to change production lines." };
  if (!z.string().uuid().safeParse(lineId).success) return { ok: false, error: "No line given" };
  if (pcsPerDay != null && (!Number.isFinite(pcsPerDay) || pcsPerDay <= 0 || !Number.isInteger(pcsPerDay))) {
    return { ok: false, error: "Pieces per day must be a whole number above 0." };
  }
  const sb = await createClient();
  // RLS turns a refused UPDATE into 0 rows with no error (production_lines is
  // scoped to the CURRENT unit), so ask for the row back and say so if none came.
  const { data, error } = await sb.from("production_lines").update({ pcs_per_day: pcsPerDay }).eq("id", lineId).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "That line could not be changed — it belongs to another unit, or was removed." };
  revalidatePath(PATH);
  return { ok: true };
}
