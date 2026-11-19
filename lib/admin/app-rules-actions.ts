"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";

type Result = { ok: true } | { ok: false; error: string };

export async function saveAppRules(input: { max_fabric_gain_pct: number }): Promise<Result> {
  if (!(await can("system_admin", "edit"))) return { ok: false, error: "Forbidden" };
  const pct = Number(input.max_fabric_gain_pct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return { ok: false, error: "Max allowed fabric gain % must be between 0 and 100" };
  const s = await createClient();
  const { data, error } = await s
    .from("app_rules")
    .update({ max_fabric_gain_pct: Math.round(pct * 100) / 100, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "The rule was not saved — you may not have permission" };
  revalidatePath("/admin/master-rules");
  revalidatePath("/process/knitting-receipts");
  return { ok: true };
}
