"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";

type Result = { ok: true } | { ok: false; error: string };

export async function saveAppRules(input: { max_fabric_gain_pct: number; max_allowed_loss_pct: number }): Promise<Result> {
  if (!(await can("system_admin", "edit"))) return { ok: false, error: "Forbidden" };
  const pct = Number(input.max_fabric_gain_pct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return { ok: false, error: "Max allowed fabric gain % must be between 0 and 100" };
  // 0917: the Knitting Order close limit — 0 ≤ x < 100, as the column's check says.
  const loss = Number(input.max_allowed_loss_pct);
  if (!Number.isFinite(loss) || loss < 0 || loss >= 100) return { ok: false, error: "Max process loss / gain % to close must be from 0 to below 100" };
  const s = await createClient();
  const { data, error } = await s
    .from("app_rules")
    .update({
      max_fabric_gain_pct: Math.round(pct * 100) / 100,
      max_allowed_loss_pct: Math.round(loss * 100) / 100,
      updated_at: new Date().toISOString(),
    })
    .eq("id", true)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "The rule was not saved — you may not have permission" };
  revalidatePath("/admin/master-rules");
  revalidatePath("/process/knitting-receipts");
  revalidatePath("/process/knitting-hub", "layout");
  return { ok: true };
}
