"use server";

import { revalidatePath } from "next/cache";

import { can } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

/**
 * HR'S BANK NAMES (0947, user 2026-11-27: "when we click the drop down there should be +
 * button, they can add themselves the bank names, if they want delete also"). Maintained from
 * the Bank dropdown on Bank Details — add, rename, delete — under hr_payroll:edit, never the
 * Master Data permissions the company's own `banks` master asks for.
 */
export type HrBank = { id: string; name: string; inactive: boolean };

type Result<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

const clean = (name: string) => name.trim().replace(/\s+/g, " ").toUpperCase();

/** Every name, switched-off ones too: a name an account already holds must still resolve. */
// created-by: exempt -- an options feeder for one dropdown, not a listing.
export async function listHrBanks(): Promise<HrBank[]> {
  const s = await createClient();
  // unbounded-read: exempt -- a short list of bank names HR types in; never near 1000 rows.
  const { data, error } = await s.from("hr_banks").select("id, name, inactive").order("name");
  // Before 0947 runs the table does not exist; the dropdown is then simply empty.
  if (error) return [];
  return (data ?? []) as HrBank[];
}

async function taken(name: string, exceptId?: string): Promise<boolean> {
  const s = await createClient();
  let q = s.from("hr_banks").select("id").ilike("name", name.replace(/[\\%_]/g, (c) => "\\" + c));
  if (exceptId) q = q.neq("id", exceptId);
  const { data } = await q.limit(1);
  return (data ?? []).length > 0;
}

export async function createHrBank(name: string): Promise<Result<{ id: string }>> {
  if (!(await can("hr_payroll", "edit"))) return { ok: false, error: "Forbidden" };
  const n = clean(name);
  if (!n) return { ok: false, error: "Enter the bank name." };
  if (await taken(n)) return { ok: false, error: `${n} already exists.` };
  const s = await createClient();
  const { data, error } = await s.from("hr_banks").insert({ name: n }).select("id").single();
  if (error) return { ok: false, error: error.message };
  revalidatePath("/hr/bank-details");
  return { ok: true, id: (data as { id: string }).id };
}

export async function updateHrBank(id: string, name: string): Promise<Result> {
  if (!(await can("hr_payroll", "edit"))) return { ok: false, error: "Forbidden" };
  const n = clean(name);
  if (!n) return { ok: false, error: "Enter the bank name." };
  if (await taken(n, id)) return { ok: false, error: `${n} already exists.` };
  const s = await createClient();
  const { error } = await s.from("hr_banks").update({ name: n }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/hr/bank-details");
  return { ok: true };
}

/**
 * Delete a name nobody's account uses. One that IS in use is switched OFF instead — it
 * leaves the list but stays on the accounts that hold it, so no saved account goes blank.
 */
export async function deleteHrBank(id: string): Promise<Result<{ inactive: boolean; usedBy?: string }>> {
  if (!(await can("hr_payroll", "edit"))) return { ok: false, error: "Forbidden" };
  const s = await createClient();
  const { count, error: useErr } = await s
    .from("hr_bank_accounts")
    .select("id", { count: "exact", head: true })
    .eq("hr_bank_id", id);
  if (useErr) return { ok: false, error: useErr.message };
  if ((count ?? 0) > 0) {
    const { error } = await s.from("hr_banks").update({ inactive: true }).eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/hr/bank-details");
    return { ok: true, inactive: true, usedBy: "staff bank accounts" };
  }
  const { error } = await s.from("hr_banks").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/hr/bank-details");
  return { ok: true, inactive: false };
}
