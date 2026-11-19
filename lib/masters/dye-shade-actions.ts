"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { dyeShadeInput, type DyeShadeInput, type DyeShadeOption } from "./dye-shade-types";
import { checkDuplicateName } from "./dup-guard";
import { deleteOrDeactivate } from "./delete-guard";

type Failure = { ok: false; error: string };
type DeleteResult = { ok: true; inactive: boolean; usedBy?: string } | Failure;

function fail(msg: string): Failure {
  return { ok: false, error: msg };
}
function rev(): void {
  revalidatePath("/masters");
  revalidatePath("/masters/materials");
  revalidatePath("/masters/materials/shades");
  revalidatePath("/process/processing-delivery");
}

/** Returns the new shade, so "+ Add Shade" on a dyeing line can pick it at once. */
export async function createDyeShade(data: DyeShadeInput): Promise<{ ok: true; id: string; shade: DyeShadeOption } | Failure> {
  if (!(await can("masters", "create"))) return fail("You do not have permission to add a shade");
  const p = dyeShadeInput.safeParse(data);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Validation failed");
  const s = await createClient();
  const dup = await checkDuplicateName(s, "dye_shades", p.data.shade_no, { nameColumn: "shade_no" });
  if (!dup.ok) return fail(dup.error);
  const { data: row, error } = await s
    .from("dye_shades")
    .insert({ ...p.data, customer_id: p.data.customer_id ?? null })
    .select("id, shade_no, shade_group, color_name, customer_id, inactive")
    .single();
  if (error || !row) return fail(error?.message ?? "The shade could not be saved");
  rev();
  return { ok: true, id: row.id as string, shade: row as DyeShadeOption };
}

export async function updateDyeShade(id: string, data: DyeShadeInput): Promise<{ ok: true } | Failure> {
  if (!(await can("masters", "edit"))) return fail("Forbidden");
  const p = dyeShadeInput.safeParse(data);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Validation failed");
  const s = await createClient();
  const dup = await checkDuplicateName(s, "dye_shades", p.data.shade_no, { nameColumn: "shade_no", excludeId: id });
  if (!dup.ok) return fail(dup.error);
  const { error } = await s.from("dye_shades").update({ ...p.data, customer_id: p.data.customer_id ?? null }).eq("id", id);
  if (error) return fail(error.message);
  rev();
  return { ok: true };
}

export async function deleteDyeShade(id: string): Promise<DeleteResult> {
  if (!(await can("masters", "delete"))) return fail("Forbidden");
  const s = await createClient();
  // A delivery line naming the shade keeps it: the guard switches it off instead.
  const res = await deleteOrDeactivate(s, "dye_shades", id, "inactive");
  if (!res.ok) return fail(res.error);
  rev();
  return { ok: true, inactive: res.inactive, usedBy: res.usedBy };
}
