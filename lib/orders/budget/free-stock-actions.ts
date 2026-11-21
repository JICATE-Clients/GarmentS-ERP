"use server";

import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import type { FreeStockPool } from "./free-stock";

/**
 * General (unassigned) stock on hand in the current unit for these items — `budget_free_stock`
 * (0918). Read for the budget's purchase lines; see `./free-stock` for what the screen does with it.
 *
 * A FAILED READ IS SAID, never an empty list: "no free stock" is a real and unremarkable answer, so a
 * broken read would be believed and the merchant would budget the full quantity again.
 */
export async function loadFreeStock(itemIds: string[]): Promise<{ ok: true; pools: FreeStockPool[] } | { ok: false; error: string }> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  const ids = [...new Set(itemIds.filter(Boolean))];
  if (ids.length === 0) return { ok: true, pools: [] };
  const s = await createClient();
  const { data, error } = await s.rpc("budget_free_stock", { p_item_ids: ids });
  if (error) return { ok: false, error: `Could not read the unassigned stock: ${error.message}` };
  const pools = ((data ?? []) as { item_id: string; uom_id: string | null; qty: number | string }[]).map((r) => ({
    item_id: r.item_id,
    uom_id: r.uom_id,
    qty: Number(r.qty),
  }));
  return { ok: true, pools };
}
