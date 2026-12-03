"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { aiFeaturesEnabled } from "@/lib/ai/feature-flag";
import { deleteOrDeactivate } from "@/lib/masters/delete-guard";
import { unitCapacityInput, type UnitCapacityInput } from "./types";

/**
 * Unit Capacity writes (5000, GarmentS-only). Same shape as every simple master's
 * actions: permission first, the Zod schema (which turns DD/MM/YYYY into ISO), then
 * the caller's session client — RLS adds the unit-allocation check on top.
 *
 * dup-check: exempt -- a dated master: a second row for the same unit on a LATER
 * effective date is how a revision is entered (AGENTS.md "Duplicates"); the same
 * unit + date twice is refused by unit_capacity_unit_date_uq, reworded below.
 */

type Result = { ok: true } | { ok: false; error: string };
type DeleteResult = { ok: true; inactive: boolean; usedBy?: string } | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const PATH = "/ai/unit-capacity";

function friendly(message: string, code?: string): string {
  if (code === "23505") return "This unit already has a capacity entry on that date. Edit it, or use a later date for a revision.";
  if (code === "42501") return "You do not have access to that unit.";
  return message;
}

export async function createUnitCapacity(data: UnitCapacityInput): Promise<Result> {
  if (!aiFeaturesEnabled()) return fail("Not available");
  if (!(await can("masters", "create"))) return fail("Forbidden");
  const p = unitCapacityInput.safeParse(data);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Validation failed");
  const s = await createClient();
  const { error } = await s.from("unit_capacity").insert(p.data);
  if (error) return fail(friendly(error.message, error.code));
  revalidatePath(PATH);
  return { ok: true };
}

export async function updateUnitCapacity(id: string, data: UnitCapacityInput): Promise<Result> {
  if (!aiFeaturesEnabled()) return fail("Not available");
  if (!(await can("masters", "edit"))) return fail("Forbidden");
  const p = unitCapacityInput.safeParse(data);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Validation failed");
  const s = await createClient();
  const { error } = await s.from("unit_capacity").update(p.data).eq("id", id);
  if (error) return fail(friendly(error.message, error.code));
  revalidatePath(PATH);
  return { ok: true };
}

export async function deleteUnitCapacity(id: string): Promise<DeleteResult> {
  if (!aiFeaturesEnabled()) return fail("Not available");
  if (!(await can("masters", "delete"))) return fail("Forbidden");
  const s = await createClient();
  const res = await deleteOrDeactivate(s, "unit_capacity", id, "is_active");
  if (!res.ok) return fail(res.error);
  revalidatePath(PATH);
  return { ok: true, inactive: res.inactive, usedBy: res.usedBy };
}
