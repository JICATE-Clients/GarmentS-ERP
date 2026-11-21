/**
 * UNASSIGNED STOCK AGAINST A BUDGET'S PURCHASE LINES (client 2026-11-20, "No. 28 Budgeting needs &
 * stock deduction"). Before buying a trim, label, yarn or fabric for an order, the merchant must see
 * what is already lying in the store as GENERAL stock — `stock_ledger` rows with no
 * `garment_order_id` and no `iwo_id` (0802's "General" owner) — and budget only the deficit:
 *
 *     Net to order = Reqd − Free stock covering it, never below 0.
 *
 * ## ADVISORY, NEVER THE COSTED QTY — deliberately
 *
 * A pulled line's Reqd is the BOM's (0591, `from_bom`): read-only on the budget, and re-checked by
 * `submitBudget` through `mergePulled`, which refuses a budget whose stored qty differs from the
 * BOM's. Lowering it would make every such budget unsubmittable. And the costing still needs the
 * whole quantity: stock moved onto the order (Stock Transfer, 0803) is charged to it at its lot rate,
 * so the material cost does not vanish — only the PURCHASE does. Finally, General stock is not
 * reserved by being seen here: two budgets open side by side see the same pool. So the screen shows
 * the free stock and the net per line, and a banner; it changes no stored figure.
 *
 * ## NO DOUBLE COUNTING
 *
 * One pool per (item, unit). Lines are served in grid order and each takes at most what is LEFT, so
 * 100 kg of free stock against two 80 kg lines covers 80 + 20 — never 80 + 80. A line in a different
 * unit from the stock is not netted (no conversion is guessed); a FOC line is not served (the buyer
 * supplies it, there is nothing to buy).
 *
 * PURE — no database, so `scripts/check-budget-free-stock.mts` can reach every clause.
 */

/** The purchase grids free stock can cover — the three `PURCHASE_TABS`. */
export const FREE_STOCK_SOURCES: ReadonlySet<string> = new Set(["yarn", "fabric", "material"]);

/** One pool of General stock, as `budget_free_stock` (0918) returns it. */
export type FreeStockPool = { item_id: string; uom_id: string | null; qty: number };

/** A budget line, as far as the allocation needs it. */
export type FreeStockLine = {
  key: string;
  source: string;
  item_id: string | null;
  uom_id: string | null;
  qty: number | string | null;
  is_foc?: boolean;
};

export type FreeStockCover = {
  /** General stock this line may draw on, after earlier lines took theirs. */
  cover: number;
  /** Reqd − cover, never below 0. */
  net: number;
};

const poolKey = (item: string, uom: string | null) => `${item}::${uom ?? ""}`;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** Line key → its cover. Only lines with some cover are in the map. */
export function allocateFreeStock(lines: readonly FreeStockLine[], pools: readonly FreeStockPool[]): Map<string, FreeStockCover> {
  const left = new Map<string, number>();
  for (const p of pools) {
    const q = Number(p.qty);
    if (!p.item_id || !Number.isFinite(q) || q <= 0) continue;
    const k = poolKey(p.item_id, p.uom_id);
    left.set(k, (left.get(k) ?? 0) + q);
  }
  const out = new Map<string, FreeStockCover>();
  for (const l of lines) {
    if (!l.item_id || l.is_foc || !FREE_STOCK_SOURCES.has(l.source)) continue;
    const reqd = Number(l.qty);
    if (!Number.isFinite(reqd) || reqd <= 0) continue;
    const k = poolKey(l.item_id, l.uom_id);
    const avail = left.get(k) ?? 0;
    if (avail <= 0) continue;
    const cover = r4(Math.min(avail, reqd));
    left.set(k, r4(avail - cover));
    out.set(l.key, { cover, net: r4(Math.max(0, reqd - cover)) });
  }
  return out;
}

/** The banner's figures: how many lines have cover, and the pools that exist at all. */
export function freeStockSummary(covers: ReadonlyMap<string, FreeStockCover>) {
  let lines = 0;
  let fully = 0;
  for (const c of covers.values()) {
    lines += 1;
    if (c.net <= 0) fully += 1;
  }
  return { lines, fully };
}
