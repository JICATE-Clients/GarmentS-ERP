"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/server";
import { getAppUser } from "@/lib/auth/server";
import { isProviderEmail } from "./provider";

/**
 * Saves the multiplier and rate (0942). Provider only — re-checked here, not just on the page.
 * USD→INR is not saved: it is fetched live (lib/ai/fx.ts).
 */
export async function saveAiBillingSettings(input: { multiplier: number; price_per_1k: number }): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await getAppUser();
  if (!me || !isProviderEmail(me.email)) return { ok: false, error: "You do not have permission to change AI billing." };
  const { multiplier, price_per_1k } = input;
  if (!Number.isFinite(multiplier) || multiplier < 1 || multiplier > 100) return { ok: false, error: "Multiplier must be between 1 and 100." };
  if (!Number.isFinite(price_per_1k) || price_per_1k < 0) return { ok: false, error: "Rate cannot be negative." };

  const { error } = await createAdminClient()
    .from("ai_billing_settings")
    .upsert({ id: true, multiplier, price_per_1k, updated_at: new Date().toISOString(), updated_by: me.email ?? me.fullName });
  if (error) return { ok: false, error: `Could not save: ${error.message}` };
  revalidatePath("/admin/ai-billing");
  revalidatePath("/admin/ai-usage");
  return { ok: true };
}
