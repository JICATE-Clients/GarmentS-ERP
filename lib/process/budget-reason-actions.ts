"use server";

import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Record why a Knitting Order's / processing delivery's rate is MORE THAN BUDGET (0932,
 * `process_orders.budget_reason`), before it goes to the MD. Only on a draft — once it is with the MD or
 * issued, the reason it was sent with is the one the MD read. An empty reason clears it.
 */
export async function setBudgetReason(orderId: string, reason: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await can("stores", "edit")) && !(await can("stores", "create"))) return { ok: false, error: "You do not have permission to change this order" };
  if (!UUID.test(orderId)) return { ok: false, error: "Order not found" };
  const text = reason.trim().toUpperCase().slice(0, 300) || null;
  const s = await createClient();
  const { error } = await s.from("process_orders").update({ budget_reason: text }).eq("id", orderId).eq("status", "draft");
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
