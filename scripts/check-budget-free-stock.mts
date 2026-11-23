/**
 * Vectors for `lib/orders/budget/free-stock.ts` — unassigned stock against a budget's purchase lines
 * (client 2026-11-20, No. 28). Run: npx --yes tsx scripts/check-budget-free-stock.mts
 */
import { allocateFreeStock, freeStockSummary } from "../lib/orders/budget/free-stock";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const L = (key: string, qty: number | string, extra: Partial<{ source: string; item_id: string | null; uom_id: string | null; is_foc: boolean }> = {}) => ({
  key,
  source: "material",
  item_id: "I1",
  uom_id: "PCS",
  qty,
  is_foc: false,
  ...extra,
});
const pool = [{ item_id: "I1", uom_id: "PCS", qty: 100 }];

// One pool, two lines: served in order, never counted twice.
const two = allocateFreeStock([L("a", 80), L("b", 80)], pool);
eq("first line fully covered", two.get("a"), { cover: 80, net: 0 });
eq("second line takes only what is left", two.get("b"), { cover: 20, net: 60 });

// Stock larger than the requirement — net never below 0.
eq("net never below 0", allocateFreeStock([L("a", 30)], pool).get("a"), { cover: 30, net: 0 });

// Exhausted pool: a third line gets nothing and is not in the map.
eq("exhausted pool leaves later lines out", allocateFreeStock([L("a", 100), L("b", 5)], pool).has("b"), false);

// A different unit is not netted (no conversion is guessed).
eq("unit mismatch not netted", allocateFreeStock([L("a", 10, { uom_id: "KGS" })], pool).size, 0);

// FOC, process grids and item-less lines draw nothing.
eq("FOC not served", allocateFreeStock([L("a", 10, { is_foc: true })], pool).size, 0);
eq("process line not served", allocateFreeStock([L("a", 10, { source: "yarn_process" })], pool).size, 0);
eq("no item not served", allocateFreeStock([L("a", 10, { item_id: null })], pool).size, 0);
eq("blank qty not served", allocateFreeStock([L("a", "")], pool).size, 0);

// Two pools of one item+unit (split rows from the read) add up.
eq("pools of one key add up", allocateFreeStock([L("a", 150)], [...pool, { item_id: "I1", uom_id: "PCS", qty: 25 }]).get("a"), { cover: 125, net: 25 });

// A FOC line ahead does not consume the pool.
const foc = allocateFreeStock([L("a", 50, { is_foc: true }), L("b", 50)], pool);
eq("FOC ahead does not consume", foc.get("b"), { cover: 50, net: 0 });

// Summary.
eq("summary", freeStockSummary(two), { lines: 2, fully: 1 });

// Yarn and fabric purchases are served too.
eq("yarn served", allocateFreeStock([L("a", 10, { source: "yarn" })], pool).get("a"), { cover: 10, net: 0 });
eq("fabric served", allocateFreeStock([L("a", 10, { source: "fabric" })], pool).get("a"), { cover: 10, net: 0 });

if (fail) {
  console.error(`\n${fail} FAILED`);
  process.exit(1);
}
console.log("\nall free-stock vectors pass");
