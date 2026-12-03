import "server-only";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * Ask GarmentS — a daily ceiling per user (go-live hardening, 2026-12-03).
 *
 * Counted in BILLED CALLS, not questions: one question can take up to
 * ASK_MAX_ITERATIONS calls (one per tool round), and the call is what costs money.
 * `ai_usage` is the billing log every Claude call already writes, so the count and
 * the bill cannot disagree. It is read with the service role because that log is
 * not readable by operators — the same client that writes it.
 *
 * The day is the IST calendar day. Override the ceiling with ASK_DAILY_CALL_LIMIT
 * in the environment; 0 or unset means the default below.
 */
export const ASK_DAILY_CALL_LIMIT_DEFAULT = 150;

export function askDailyCallLimit(): number {
  const n = Number(process.env.ASK_DAILY_CALL_LIMIT);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : ASK_DAILY_CALL_LIMIT_DEFAULT;
}

/** Midnight IST today, as a UTC ISO string. */
function istMidnightUtc(now = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const midnightIst = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  return new Date(midnightIst - 330 * 60_000).toISOString();
}

export type AskAllowance = { allowed: true } | { allowed: false; used: number; limit: number };

/** Fails OPEN on a read error: a broken counter must not take the assistant down. */
export async function askAllowance(userId: string): Promise<AskAllowance> {
  const limit = askDailyCallLimit();
  try {
    const { count, error } = await createAdminClient()
      .from("ai_usage")
      .select("id", { count: "exact", head: true })
      .eq("feature", "ask_agent")
      .eq("user_id", userId)
      .gte("created_at", istMidnightUtc());
    if (error) {
      console.error("[ask] daily count failed:", error.message);
      return { allowed: true };
    }
    const used = count ?? 0;
    return used >= limit ? { allowed: false, used, limit } : { allowed: true };
  } catch (e) {
    console.error("[ask] daily count failed:", e);
    return { allowed: true };
  }
}
