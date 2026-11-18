"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";
import { getDyeingConfirmedRates, getKnitConfirmedRates, getPlannedColours, getProcessBudgetRate, getProcessConfirmedRates } from "./rate-confirmation-service";
import { SHADE_GROUPS, type KnitConfirmedRate, type ProcessConfirmedRate, type RateConfirmationInput, type ShadeConfirmedRate } from "./rate-confirmation-types";

type Fail = { ok: false; error: string };
const PATH = "/process/rate-confirmations";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The checks the screen also shows — repeated here because the action is the guard (a stale
 * tab or a second window reaches it directly). The database's constraints are the last line:
 * validity needs its RE / date (`prc_*` checks), one rate per category (`uq_prcl_category`).
 */
function problemOf(input: RateConfirmationInput): string | null {
  if (!UUID.test(input.vendor_id)) return "Pick the vendor";
  if (!["category", "shade", "process"].includes(input.pricing_mode)) return "Pick the pricing";
  if (!input.confirmed_on) return "Enter the Confirmed On date";
  if (input.validity === "this_order" && !input.sales_order_id) return "Pick the RE this rate is for";
  if (input.validity === "until_date") {
    if (!input.valid_until) return "Enter the date the rate is valid until";
    if (input.valid_until < input.confirmed_on) return "Valid Until cannot be before Confirmed On";
  }
  const what = input.pricing_mode === "category" ? "fabric category" : input.pricing_mode === "shade" ? "shade group" : "process";
  if (!input.lines.length) return `Enter a rate for at least one ${what}`;
  const seen = new Set<string>();
  for (const l of input.lines) {
    const okKey = input.pricing_mode === "shade" ? SHADE_GROUPS.some((g) => g.value === l.key) : UUID.test(l.key);
    if (!okKey) return `Every line needs its ${what}`;
    if (seen.has(l.key)) return `A ${what} is on this confirmation twice`;
    seen.add(l.key);
    if (!(l.basic_rate > 0)) return "Every Basic Rate must be more than 0";
    if (!(l.gst_rate_pct >= 0 && l.gst_rate_pct <= 28)) return "GST % must be between 0 and 28";
  }
  return null;
}

/** Create (id null) or update a rate confirmation — the header, then its lines rewritten. */
export async function saveRateConfirmation(id: string | null, input: RateConfirmationInput): Promise<{ ok: true; id: string } | Fail> {
  if (!(await can("stores", id ? "edit" : "create"))) return { ok: false, error: "You do not have permission to confirm job-work rates" };
  const problem = problemOf(input);
  if (problem) return { ok: false, error: problem };
  const s = await createClient();
  const header = {
    vendor_id: input.vendor_id,
    pricing_mode: input.pricing_mode,
    validity: input.validity,
    sales_order_id: input.validity === "this_order" ? input.sales_order_id : null,
    valid_until: input.validity === "until_date" ? input.valid_until : null,
    confirmed_on: input.confirmed_on,
    // CAPITALS on stored text (AGENTS.md "CAPITALS").
    remarks: input.remarks?.trim() ? input.remarks.trim().toUpperCase() : null,
  };
  let savedId = id;
  if (id) {
    const { data, error } = await s.from("process_rate_confirmations").update(header).eq("id", id).select("id").maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!data) return { ok: false, error: "That rate confirmation could not be changed — it may have been deleted" };
    const { error: dErr } = await s.from("process_rate_confirmation_lines").delete().eq("confirmation_id", id);
    if (dErr) return { ok: false, error: dErr.message };
  } else {
    const { data, error } = await s.from("process_rate_confirmations").insert(header).select("id").single();
    if (error) return { ok: false, error: error.message };
    savedId = data.id as string;
  }
  const { error: lErr } = await s.from("process_rate_confirmation_lines").insert(
    input.lines.map((l, i) => ({
      confirmation_id: savedId,
      sno: i + 1,
      // The key lands in its mode's column; the other two stay null (0859 `prcl_one_key`).
      category_id: input.pricing_mode === "category" ? l.key : null,
      shade_group: input.pricing_mode === "shade" ? l.key : null,
      process_id: input.pricing_mode === "process" ? l.key : null,
      basic_rate: l.basic_rate,
      gst_rate_pct: l.gst_rate_pct,
    })),
  );
  if (lErr) {
    // A brand-new header with no lines is not a confirmation — take it back.
    if (!id && savedId) await s.from("process_rate_confirmations").delete().eq("id", savedId);
    return { ok: false, error: lErr.code === "23505" ? "The same line is on this confirmation twice" : lErr.message };
  }
  await writeAudit({
    action: id ? "rate_confirmation.updated" : "rate_confirmation.created",
    entityType: "process_rate_confirmation",
    entityId: savedId!,
    metadata: { vendor_id: input.vendor_id, mode: input.pricing_mode, lines: input.lines.length },
  });
  revalidatePath(PATH);
  revalidatePath("/process/knitting-hub");
  return { ok: true, id: savedId! };
}

export async function deleteRateConfirmation(id: string): Promise<{ ok: true } | Fail> {
  if (!(await can("stores", "delete"))) return { ok: false, error: "You do not have permission to delete a rate confirmation" };
  const s = await createClient();
  // RLS turns a refused delete into 0 rows SILENTLY — ask for the row back (AGENTS.md).
  const { data, error } = await s.from("process_rate_confirmations").delete().eq("id", id).select("id, code");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "That rate confirmation could not be deleted" };
  await writeAudit({ action: "rate_confirmation.deleted", entityType: "process_rate_confirmation", entityId: id, metadata: { code: data[0].code } });
  revalidatePath(PATH);
  revalidatePath("/process/knitting-hub");
  return { ok: true };
}

/** The dyeing order form's read: the RE's planned colours, off its current Fabric BOM (0861). */
export async function loadPlannedColours(salesOrderId: string): Promise<string[]> {
  if (!(await can("stores", "view")) || !UUID.test(salesOrderId)) return [];
  try {
    return await getPlannedColours(salesOrderId);
  } catch {
    return [];
  }
}

/** The finishing order form's read: the processor's Process-wise rates in force today (0862). */
export async function loadProcessConfirmedRates(vendorId: string): Promise<ProcessConfirmedRate[]> {
  if (!(await can("stores", "view")) || !UUID.test(vendorId)) return [];
  try {
    return await getProcessConfirmedRates(vendorId);
  } catch {
    return [];
  }
}

/** The finishing line's budget figure: the RE's approved rate for that process (0862) — null = none. */
export async function loadProcessBudgetRate(salesOrderId: string, processId: string, itemId: string | null): Promise<number | null> {
  if (!(await can("stores", "view")) || !UUID.test(salesOrderId) || !UUID.test(processId)) return null;
  try {
    return await getProcessBudgetRate(salesOrderId, processId, itemId && UUID.test(itemId) ? itemId : null);
  } catch {
    return null;
  }
}

/** The dyeing order form's read: the dyer's shade-group rates in force today. */
export async function loadDyeingConfirmedRates(vendorId: string): Promise<ShadeConfirmedRate[]> {
  if (!(await can("stores", "view")) || !UUID.test(vendorId)) return [];
  try {
    return await getDyeingConfirmedRates(vendorId);
  } catch {
    // An enrichment: without it the line's rate is typed, as before.
    return [];
  }
}

/** The Knitting Order editor's read: the knitter's category rates in force today. */
export async function loadKnitConfirmedRates(vendorId: string): Promise<KnitConfirmedRate[]> {
  if (!(await can("stores", "view")) || !UUID.test(vendorId)) return [];
  try {
    return await getKnitConfirmedRates(vendorId);
  } catch {
    // An enrichment: without it the KO's Basic Rate is simply typed, as before.
    return [];
  }
}
