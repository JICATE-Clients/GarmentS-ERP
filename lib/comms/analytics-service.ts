import "server-only";
import { createClient } from "@/lib/supabase/server";
import { isCommsMissing } from "./service";
import { WorkspaceDenied } from "./workspace-service";
import type { AnalyticsRange, PulseAnalytics } from "./analytics";

/**
 * Pulse ▸ Analytics (0857). One RPC; the database refuses anyone who is not a
 * workspace owner or admin (42501 → WorkspaceDenied). `null` = 0857 is not
 * applied yet. A failed query is an error, never an empty page.
 */
export async function getPulseAnalytics(days: AnalyticsRange, department: string | null): Promise<PulseAnalytics | null> {
  const s = await createClient();
  const { data, error } = await s.rpc("comm_analytics", { p_days: days, p_department: department });
  if (error) {
    if (error.code === "42501") throw new WorkspaceDenied(error.message);
    if (isCommsMissing(Object.assign(new Error(`comm_analytics: ${error.message}`), { code: error.code }))) return null;
    throw new Error(`Could not read Pulse analytics: ${error.message}`);
  }
  return data as PulseAnalytics;
}
