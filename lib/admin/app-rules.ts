import "server-only";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_MAX_FABRIC_GAIN_PCT } from "@/lib/production/knit-gain";

/** App-wide business rules an admin sets (0881 `app_rules`, one row). */
export type AppRules = { max_fabric_gain_pct: number };

export async function getAppRules(): Promise<AppRules> {
  const s = await createClient();
  const { data, error } = await s.from("app_rules").select("max_fabric_gain_pct").eq("id", true).maybeSingle();
  // Before 0881 is applied the table is absent — the code default stands rather than the page failing.
  if (error && error.code !== "PGRST205" && error.code !== "42P01") throw new Error(`Could not read the master rules: ${error.message}`);
  return { max_fabric_gain_pct: data ? Number(data.max_fabric_gain_pct) : DEFAULT_MAX_FABRIC_GAIN_PCT };
}
