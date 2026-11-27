/**
 * Vectors for the T&A Hub engine (`lib/orders/ta-hub/engine.ts`).
 *
 *   npx --yes tsx scripts/check-ta-hub.mts
 *
 * Calendar used below (2026): 11-22, 11-29, 12-06 are Sundays; Saturday works.
 * "Today" is pinned to 2026-11-25 (a Wednesday) so the vectors never depend on
 * the day they run.
 */
import {
  capacityLoad,
  hubState,
  projectChain,
  windowStart,
  workingDaysAfter,
  workingDaysIn,
} from "../lib/orders/ta-hub/engine";

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
}

const T = "2026-11-25";
const exp = (xs: { expected: string | null }[]) => xs.map((x) => x.expected);

// --- working-day counting --------------------------------------------------
check("Fri → Wed is 4 working days (Sunday skipped)", workingDaysAfter("2026-11-20", "2026-11-25"), 4);
check("same day is 0", workingDaysAfter("2026-12-01", "2026-12-01"), 0);
check("backwards is 0, never negative", workingDaysAfter("2026-12-03", "2026-12-01"), 0);
check("window Sat–Mon holds 2 working days", workingDaysIn("2026-12-05", "2026-12-07"), ["2026-12-05", "2026-12-07"]);
check("a 3-day window ending Mon starts Fri (Sunday skipped)", windowStart("2026-12-07", 3), "2026-12-04");

// --- projection ------------------------------------------------------------
check(
  "no delay → every step on plan",
  exp(projectChain([{ planned: "2026-12-01", actual: null, revised: null }, { planned: "2026-12-03", actual: null, revised: null }], T)),
  ["2026-12-01", "2026-12-03"],
);
check(
  "revised +2 working days pushes the next step 2 working days",
  exp(projectChain([{ planned: "2026-12-01", actual: null, revised: "2026-12-03" }, { planned: "2026-12-03", actual: null, revised: null }], T)),
  ["2026-12-03", "2026-12-05"],
);
check(
  "the push skips Sunday",
  exp(projectChain([{ planned: "2026-12-01", actual: null, revised: "2026-12-03" }, { planned: "2026-12-05", actual: null, revised: null }], T)),
  ["2026-12-03", "2026-12-08"],
);
check(
  "the push skips a holiday",
  exp(
    projectChain(
      [{ planned: "2026-12-01", actual: null, revised: "2026-12-03" }, { planned: "2026-12-05", actual: null, revised: null }],
      T,
      new Set(["2026-12-07"]),
    ),
  ),
  ["2026-12-03", "2026-12-09"],
);
check(
  "a step done on plan after a delay brings the chain back",
  exp(
    projectChain(
      [
        { planned: "2026-12-01", actual: null, revised: "2026-12-03" },
        { planned: "2026-12-04", actual: "2026-12-04", revised: null },
        { planned: "2026-12-08", actual: null, revised: null },
      ],
      T,
    ),
  ),
  ["2026-12-03", "2026-12-04", "2026-12-08"],
);
check(
  "an open step already past is expected today, and pushes the next one",
  exp(projectChain([{ planned: "2026-11-20", actual: null, revised: null }, { planned: "2026-11-27", actual: null, revised: null }], T)),
  ["2026-11-25", "2026-12-02"],
);
check(
  "done early never pulls the next step forward",
  exp(projectChain([{ planned: "2026-12-03", actual: "2026-12-01", revised: null }, { planned: "2026-12-05", actual: null, revised: null }], T)),
  ["2026-12-01", "2026-12-05"],
);
check(
  "a bypassed step carries the slip through",
  exp(
    projectChain(
      [
        { planned: "2026-12-01", actual: null, revised: "2026-12-03" },
        { planned: "2026-12-02", actual: null, revised: null, bypassed: true },
        { planned: "2026-12-03", actual: null, revised: null },
      ],
      T,
    ),
  ),
  ["2026-12-03", null, "2026-12-05"],
);

// --- state -----------------------------------------------------------------
check("done on time", hubState({ planned: "2026-11-20", actual: "2026-11-20", revised: null }, T), "done");
check("done late", hubState({ planned: "2026-11-20", actual: "2026-11-21", revised: null }, T), "done_late");
check("open past planned → overdue", hubState({ planned: "2026-11-24", actual: null, revised: null }, T), "overdue");
check("revised still ahead → delayed", hubState({ planned: "2026-11-24", actual: null, revised: "2026-11-28" }, T), "delayed");
check("revised already past → overdue", hubState({ planned: "2026-11-20", actual: null, revised: "2026-11-24" }, T), "overdue");
check("due today", hubState({ planned: T, actual: null, revised: null }, T), "due_today");
check("within 7 days → upcoming", hubState({ planned: "2026-12-01", actual: null, revised: null }, T), "upcoming");
check("further out → pending", hubState({ planned: "2026-12-20", actual: null, revised: null }, T), "pending");

// --- capacity --------------------------------------------------------------
const LINES = [
  { unitId: "U", pcsPerDay: 1000 },
  { unitId: "U", pcsPerDay: 1000 },
  { unitId: "V", pcsPerDay: null },
];
const cap = capacityLoad(LINES, [
  { key: "A", unitId: "U", qty: 6000, start: "2026-12-01", end: "2026-12-03" }, // 2000/day
  { key: "B", unitId: "U", qty: 3000, start: "2026-12-03", end: "2026-12-05" }, // 1000/day
  { key: "C", unitId: "V", qty: 999999, start: "2026-12-01", end: "2026-12-01" },
]);
check("unit capacity is the sum of its lines", cap.capacityByUnit.get("U"), 2000);
check("a unit with no figures says not set", cap.capacityByUnit.get("V"), null);
check("the shared day is overbooked for A", cap.flags.get("A"), { peakPct: 150, days: ["2026-12-03"], capacity: 2000 });
check("…and for B", cap.flags.get("B"), { peakPct: 150, days: ["2026-12-03"], capacity: 2000 });
check("not set never alerts", cap.flags.has("C"), false);
check(
  "exactly at capacity is not overbooked",
  capacityLoad(LINES, [{ key: "A", unitId: "U", qty: 6000, start: "2026-12-01", end: "2026-12-03" }]).flags.size,
  0,
);
check(
  "Sunday carries no load (2 working days in Sat–Mon)",
  capacityLoad([{ unitId: "U", pcsPerDay: 1000 }], [{ key: "A", unitId: "U", qty: 3000, start: "2026-12-05", end: "2026-12-07" }]).flags.get("A"),
  { peakPct: 150, days: ["2026-12-05", "2026-12-07"], capacity: 1000 },
);

console.log(failed === 0 ? "\nOK — every T&A Hub vector holds." : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
