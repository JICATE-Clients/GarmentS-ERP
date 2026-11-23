"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";
import { today as localToday } from "@/lib/calendar";
import { getDyeingConfirmedRates, getKnitConfirmedRates, getPlannedColours, getProcessBudgetRate, getProcessConfirmedRates, listRateConfirmations } from "./rate-confirmation-service";
import { SHADE_GROUPS, type KnitConfirmedRate, type ProcessConfirmedRate, type RateConfirmation, type RateConfirmationInput, type ShadeConfirmedRate } from "./rate-confirmation-types";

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
    if (l.sub_category_id && (input.pricing_mode === "category" || !UUID.test(l.sub_category_id))) return "A knitting rate takes no sub-process";
    // 0915: "DYEING" and "DYEING [WITH BIOWASH]" are two lines, not a duplicate.
    const full = `${l.key}|${l.sub_category_id ?? ""}`;
    if (seen.has(full)) return `A ${what} is on this confirmation twice`;
    seen.add(full);
    if (!(l.basic_rate > 0)) return "Every Basic Rate must be more than 0";
    if (!(l.gst_rate_pct >= 0 && l.gst_rate_pct <= 28)) return "GST % must be between 0 and 28";
  }
  return null;
}

/**
 * Create (id null) or update a rate confirmation — ONE call, `rate_confirmation_save` (Phase 5).
 * It saves IN PLACE: line ids survive, so the KO / delivery lines linked to them (0875
 * `rate_line_id`) are not orphaned the way the old delete-and-reinsert would have orphaned them.
 * A card in use is refused by the database (P0001 "… is used on DC-… — revise it instead"), and
 * that sentence is shown as it comes.
 */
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
  const { data, error } = await s.rpc("rate_confirmation_save", {
    p_id: id,
    p_header: header,
    // `key` = category id / shade-group code / process id, by the header's pricing mode.
    p_lines: input.lines.map((l) => ({ key: l.key, sub_category_id: l.sub_category_id ?? null, basic_rate: l.basic_rate, gst_rate_pct: l.gst_rate_pct })),
  });
  if (error) return { ok: false, error: error.code === "23505" ? "The same line is on this confirmation twice" : error.message };
  if (!data) return { ok: false, error: "That rate confirmation could not be saved — it may have been deleted" };
  const savedId = data as string;
  await writeAudit({
    action: id ? "rate_confirmation.updated" : "rate_confirmation.created",
    entityType: "process_rate_confirmation",
    entityId: savedId,
    metadata: { vendor_id: input.vendor_id, mode: input.pricing_mode, lines: input.lines.length },
  });
  revalidatePath(PATH);
  revalidatePath("/process/knitting-hub");
  return { ok: true, id: savedId };
}

/**
 * REVISE a card (Phase 5): `rate_confirmation_revise` copies its header + lines as the next
 * REV-nn, effective from `effectiveFrom` — today or later (R3 (a): a backdated revision would
 * change which rate a back-dated new order picks, silently). The original is untouched.
 */
export async function reviseRateConfirmation(id: string, effectiveFrom: string): Promise<{ ok: true; id: string; card: RateConfirmation | null } | Fail> {
  if (!(await can("stores", "create"))) return { ok: false, error: "You do not have permission to revise a rate confirmation" };
  if (!UUID.test(id)) return { ok: false, error: "Pick the rate confirmation to revise" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) return { ok: false, error: "Enter the Effective From date" };
  if (effectiveFrom < localToday()) return { ok: false, error: "Effective From cannot be before today" };
  const s = await createClient();
  const { data, error } = await s.rpc("rate_confirmation_revise", { p_id: id, p_effective: effectiveFrom });
  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: false, error: "The revision could not be created" };
  const newId = data as string;
  await writeAudit({ action: "rate_confirmation.revised", entityType: "process_rate_confirmation", entityId: newId, metadata: { revision_of: id, effective_from: effectiveFrom } });
  revalidatePath(PATH);
  revalidatePath("/process/knitting-hub");
  // The new card, read the way the list reads it (its "previous rate" = the card it revises), so
  // the screen opens it straight away. Null if the read fails — the list refresh still shows it.
  let card: RateConfirmation | null = null;
  try {
    card = (await listRateConfirmations()).find((c) => c.id === newId) ?? null;
  } catch {
    card = null;
  }
  return { ok: true, id: newId, card };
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
export async function loadProcessBudgetRate(salesOrderId: string, processId: string, itemId: string | null, subId: string | null = null): Promise<number | null> {
  if (!(await can("stores", "view")) || !UUID.test(salesOrderId) || !UUID.test(processId)) return null;
  try {
    return await getProcessBudgetRate(salesOrderId, processId, itemId && UUID.test(itemId) ? itemId : null, subId && UUID.test(subId) ? subId : null);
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
