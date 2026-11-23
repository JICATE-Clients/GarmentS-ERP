import "server-only";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_MAX_FABRIC_GAIN_PCT } from "@/lib/production/knit-gain";
import { DEFAULT_MAX_ALLOWED_LOSS_PCT } from "@/lib/production/knit-close-gate";

/**
 * App-wide business rules an admin sets (0881 `app_rules`, one row).
 * `max_allowed_loss_pct` (0917) — the process loss / gain % a Knitting Order may be closed at
 * without an Admin.
 */
export type AppRules = { max_fabric_gain_pct: number; max_allowed_loss_pct: number };

export async function getAppRules(): Promise<AppRules> {
  const s = await createClient();
  const { data, error } = await s.from("app_rules").select("*").eq("id", true).maybeSingle();
  // Before 0881 is applied the table is absent — the code default stands rather than the page failing.
  // `select("*")` so the page still loads between this deploy and 0917 adding its column.
  if (error && error.code !== "PGRST205" && error.code !== "42P01") throw new Error(`Could not read the master rules: ${error.message}`);
  const row = (data ?? null) as { max_fabric_gain_pct?: number | null; max_allowed_loss_pct?: number | null } | null;
  return {
    max_fabric_gain_pct: row?.max_fabric_gain_pct != null ? Number(row.max_fabric_gain_pct) : DEFAULT_MAX_FABRIC_GAIN_PCT,
    max_allowed_loss_pct: row?.max_allowed_loss_pct != null ? Number(row.max_allowed_loss_pct) : DEFAULT_MAX_ALLOWED_LOSS_PCT,
  };
}
