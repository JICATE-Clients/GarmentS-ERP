/**
 * check:rate-alerts — `benchAlert` (plan Part C, 0944) against fixed vectors.
 *   npx tsx scripts/check-rate-alerts.mts
 */
import { asRate, benchAlert, type RateBench } from "../lib/sales/sample-costing/benchmarks";

let failed = 0;
const ok = (cond: boolean, what: string) => {
  if (!cond) {
    failed++;
    console.error(`  FAIL  ${what}`);
  }
};
// SINGLE JERSEY's real spread on 2026-11-27: median 543.40 over 24 costings.
const sj: RateBench = { n: 24, median: 543.4, lo: 390.5, hi: 737, last: 586.42, lastCode: "CST/26-27/0027" };

console.log("check:rate-alerts");
ok(benchAlert(sj, 529) === null, "a rate inside ±25% says nothing");
ok(benchAlert(sj, 543.4 * 1.25) === null, "exactly 25% off is still inside");
const low = benchAlert(sj, 300);
ok(!!low && low.startsWith("45% below usual"), `a low-ball rate is flagged (${low})`);
ok(!!low && low.includes("24 costings") && low.includes("CST/26-27/0027"), "it says how many costings and the latest");
ok(!!benchAlert(sj, 800)?.startsWith("47% above usual"), "a high rate is flagged");
ok(benchAlert({ ...sj, n: 2 }, 300) === null, "fewer than 3 costings: no alert");
ok(benchAlert(undefined, 300) === null, "no history: no alert");
ok(benchAlert(sj, null) === null && benchAlert(sj, 0) === null, "a blank or zero box: no alert");
ok(asRate("") === null && asRate("abc") === null && asRate(" 529.1 ") === 529.1, "asRate reads only a real number");

if (failed) {
  console.error(`check:rate-alerts — ${failed} failed`);
  process.exit(1);
}
console.log("check:rate-alerts — all passed");
