import "server-only";
import { createClient } from "@/lib/supabase/server";

/**
 * NO BUDGET GOES FOR APPROVAL WITHOUT ITS ORDER'S T&A (user 2026-11-25,
 * client T&A review: "the order cannot move on until the initial T&A schedule
 * is generated"; the user placed the gate at budget SUBMIT, not order save —
 * the order-save hold was made advisory on 2026-08-31 and stays that way).
 *
 * "Has a T&A" = at least one row on the order ladder
 * (`garment_order_amendment_ta_activities`). Order Entry seeds the default
 * activities when an order is saved, so a normal order passes untouched; this
 * refuses only an order whose ladder was emptied or never saved.
 *
 * Returns the sentence the operator is told, or null.
 */
export async function taSubmitProblem(garmentOrderIds: readonly string[]): Promise<string | null> {
  const ids = [...new Set(garmentOrderIds.filter(Boolean))];
  if (!ids.length) return null;
  const s = await createClient();
  const [ladder, docs] = await Promise.all([
    s.from("garment_order_amendment_ta_activities").select("amendment_id").in("amendment_id", ids),
    s.from("garment_order_amendments").select("id, code, sales_order:sales_orders(order_number)").in("id", ids),
  ]);
  if (ladder.error) throw new Error(`Could not read the orders' T&A: ${ladder.error.message}`);
  if (docs.error) throw new Error(`Could not read the orders: ${docs.error.message}`);
  const has = new Set(((ladder.data ?? []) as { amendment_id: string }[]).map((r) => r.amendment_id));
  const missing = ids.filter((id) => !has.has(id));
  if (!missing.length) return null;
  type Doc = { id: string; code: string | null; sales_order: { order_number: string | null } | { order_number: string | null }[] | null };
  const name = (id: string) => {
    const d = ((docs.data ?? []) as unknown as Doc[]).find((x) => x.id === id);
    const so = Array.isArray(d?.sales_order) ? d?.sales_order[0] : d?.sales_order;
    return so?.order_number ?? d?.code ?? "this order";
  };
  const names = missing.map(name).join(", ");
  return `Generate the T&A for ${names} first — open the order's T&A tab and save it (Orders ▸ Order Management ▸ T&A Hub shows it), then send the budget.`;
}
