/**
 * check:target-levers — every lever `targetLevers` offers (plan Part B) is applied to a
 * real costing and the costing's OWN `costingSummary` is re-run: the calculated FOB
 * must land on the buyer's target. A lever that only sounds right fails here.
 *
 *   npx tsx scripts/check-target-levers.mts
 */
import { costingSummary, type CostingInput } from "../lib/sales/sample-costing/calc";
import { targetLevers } from "../lib/sales/sample-costing/target-levers";

let failed = 0;
const ok = (cond: boolean, what: string) => {
  if (!cond) {
    failed++;
    console.error(`  FAIL  ${what}`);
  }
};

const base = (over: Partial<CostingInput["terms"]> = {}, cmt = "100", grams = "200", rate = "500"): CostingInput => ({
  pieces: [{ key: "p1", cmt, cmt_direct: true, lines: [], testing_cost: "", bank_cost: "", sample_cost: "" }],
  fabrics: [{ key: "f1", yarn_rate: "", yarns: [], knitting_rate: "", dyeing_rate: "", finishing_rate: "", process_loss_pct: "", is_direct: true, direct_rate: rate, processes: [] }],
  weights: [{ piece_key: "p1", fabric_key: "f1", size_name: null, weight_g: grams, length_cm: "", width_cm: "", gsm: "", wastage_pct: "" }],
  trims: [{ piece_key: "p1", qty: "", rate: "20", is_direct: true, pack_price: "", pack_size: "" }],
  terms: { margin_pct: "30", garment_waste_pct: "5", overhead_pct: "2", discount_pct: "", freight_per_pc: "1", insurance_per_pc: "", exchange_rate: "90", ...over },
  quotes: {},
});
const calcOf = (c: CostingInput) => costingSummary(c).groups[0].total.calc!;
const totals = (c: CostingInput) => costingSummary(c).groups[0].total;

console.log("check:target-levers");
const c0 = base();
const t0 = totals(c0);
const fob = calcOf(c0);
const target = Math.round((fob - 0.25) * 100) / 100; // 25 cents over the buyer's price
const gap = targetLevers({ net: t0.net, fabric: t0.fabric, cmt: t0.cmt, trims: t0.trims, grams: 200 }, c0.terms, fob, target, 1);
ok(!!gap && Math.abs(gap.over - (fob - target)) < 0.006, `the gap is the quote over the target (${gap?.over})`);
const lever = (k: string) => gap!.levers.find((l) => l.key === k)!;
const near = (v: number, label: string) => ok(Math.abs(v - target) < 0.01, `${label}: FOB ${v.toFixed(4)} reaches the target ${target}`);

// Margin, applied as offered.
near(calcOf(base({ margin_pct: lever("margin").apply!.value })), "margin lever");
// Rejection: 5% of ₹ 220 net is ₹ 11, under the ₹ 22.50 this gap needs — so it is said
// to be out of reach, and for a 10-cent gap it is offered and lands on that target.
ok(lever("rejection").feasible === false && !lever("rejection").apply, "rejection that cannot close the gap is marked unreachable");
{
  const t10 = Math.round((fob - 0.1) * 100) / 100;
  const g10 = targetLevers({ net: t0.net, fabric: t0.fabric, cmt: t0.cmt, trims: t0.trims, grams: 200 }, c0.terms, fob, t10, 1)!;
  const v = calcOf(base({ garment_waste_pct: g10.levers.find((l) => l.key === "rejection")!.apply!.value }));
  ok(Math.abs(v - t10) < 0.01, `rejection lever: FOB ${v.toFixed(4)} reaches the target ${t10}`);
}
// CMT: the "→" figure.
const cmtTo = lever("cmt").change.split("→ ₹ ")[1].split(" ")[0].replace(/,/g, "");
near(calcOf(base({}, cmtTo)), "CMT lever");
// Fabric weight: the "→" grams.
const gTo = lever("grams").change.split("→ ")[1].split(" g")[0];
near(calcOf(base({}, "100", gTo)), "fabric weight lever");
// Fabric price per kg: the "→" rate.
const kgTo = lever("fabric_rate").change.split("→ ₹ ")[1].split(" ")[0].replace(/,/g, "");
near(calcOf(base({}, "100", "200", kgTo)), "fabric price lever");

// A target the margin cannot reach alone is said, not offered.
const far = targetLevers({ net: t0.net, fabric: t0.fabric, cmt: t0.cmt, trims: t0.trims, grams: 200 }, c0.terms, fob, 0.5, 1);
ok(!!far && far.levers.find((l) => l.key === "margin")?.feasible === false && !far.levers.find((l) => l.key === "margin")?.apply, "an unreachable margin is marked, with no Try");
// A margin under the floor is warned.
const thin = targetLevers({ net: t0.net, fabric: t0.fabric, cmt: t0.cmt, trims: t0.trims, grams: 200 }, c0.terms, fob, Math.round(fob * 0.9 * 100) / 100, 1);
ok(!!thin?.levers.find((l) => l.key === "margin")?.warn, "a margin under the floor carries a warning");
// At or under the target there is nothing to show.
ok(targetLevers({ net: t0.net, fabric: t0.fabric, cmt: t0.cmt, trims: t0.trims, grams: 200 }, c0.terms, fob, fob, 1) === null, "a quote at the target shows no panel");
ok(targetLevers({ net: t0.net, fabric: t0.fabric, cmt: t0.cmt, trims: t0.trims, grams: 200 }, c0.terms, fob, null, 1) === null, "no target, no panel");

if (failed) {
  console.error(`check:target-levers — ${failed} failed`);
  process.exit(1);
}
console.log("check:target-levers — all passed");
