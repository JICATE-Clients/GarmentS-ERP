/**
 * Vectors for `lib/orders/sample-link/fabric-bom-fill.ts` — Fabric BOM ▸ Fill
 * from Approved Sample (user 2026-11-16). Each sits where a plausible
 * implementation goes wrong:
 *
 *   1. A weight line fills the entry of its own structure sharing its panels —
 *      never the rib's entry with the body's weight.
 *   2. BLANK CELLS ONLY: a gram the merchandiser typed stands.
 *   3. A size weighed by name lands on THAT size; an every-size line answers
 *      every size; a size name the order does not sell is reported, not guessed.
 *   4. A panel another entry already covers is not allocated twice.
 *   5. No entry of the structure → nothing invented (an entry is a FABRIC, the
 *      costing names a structure), and the reason is said.
 *   6. The route fills only an EMPTY one; each Stage only where the master
 *      pins it; the process loss is never split into steps.
 *
 * `npx --yes tsx scripts/check-sample-fabric-fill.mts`
 */
import { declaredFabricItem, seedFabricItemOk } from "@/lib/orders/fabric-bom/component-map";
import { sampleFabricBomFill, stepStages, type FillContext, type FillEntry, type StyleSampleFabrics } from "@/lib/orders/sample-link/fabric-bom-fill";

let failed = 0;
function eq(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) {
    failed++;
    console.error(`FAIL ${label}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`);
  } else console.log(`ok   ${label}`);
}

const SJ = "struct-sj";
const RIB = "struct-rib";
const TOP = "coord-top";
const sizes = [
  { size_id: "zS", label: "S" },
  { size_id: "zM", label: "M" },
];
const entry = (over: Partial<FillEntry>): FillEntry => ({
  key: "e?",
  style_ref_no: "ST1",
  structure_id: SJ,
  item_id: "fab-sj",
  panels: [],
  size_wise: false,
  sizes: [],
  ...over,
});
const ctx = (over: Partial<FillContext> = {}): FillContext => ({
  sameStyle: (a, b) => a.trim().toUpperCase() === b.trim().toUpperCase(),
  orderSizes: () => sizes,
  panelTakenElsewhere: () => false,
  routeBlocked: () => null,
  stagesOf: (pid) =>
    ({
      knit: [{ id: "grey", rank: 0 }],
      dye: [{ id: "dyed", rank: 1 }],
      compact: [
        { id: "grey", rank: 0 },
        { id: "dyed", rank: 1 },
      ],
    })[pid] ?? [],
  knittingProcessId: "knit",
  isKnitting: (pid) => pid === "knit",
  ...over,
});
const sample = (fabrics: StyleSampleFabrics["fabrics"]): StyleSampleFabrics[] => [
  { style_ref_no: "ST1", label: "SMP/1", fabrics },
];
const fabric = (over: Partial<StyleSampleFabrics["fabrics"][number]>) => ({
  structure_id: SJ,
  structure_name: "SINGLE JERSEY",
  quality: "",
  is_direct: false,
  process_loss_pct: null,
  knitting_rated: false,
  processes: [],
  yarns: [],
  weights: [],
  ...over,
});

// ── 1. Matching by structure and panels ──
const body = { coordinate_id: TOP, component_ids: ["body"], size_name: "S", grams: 180, length_cm: 70, width_cm: 50 };
const ribW = { coordinate_id: TOP, component_ids: ["neck"], size_name: null, grams: 20, length_cm: null, width_cm: null };
const p1 = sampleFabricBomFill(
  [
    entry({ key: "eRib", structure_id: RIB, item_id: "fab-rib", panels: [{ coordinate_id: TOP, component_id: "neck" }] }),
    entry({ key: "eSj" }),
  ],
  sample([fabric({ weights: [body] }), fabric({ structure_id: RIB, structure_name: "RIB", weights: [ribW] })]),
  ctx(),
);
eq("1a body weight fills the jersey entry", p1.entries.find((e) => e.key === "eSj")?.sizes, [
  { size_id: "zS", grams: "180", length: "70", table_width: "50" },
]);
eq("1b and gives it the panels", p1.entries.find((e) => e.key === "eSj")?.panels, [{ coordinate_id: TOP, component_id: "body" }]);
eq("1c a size weighed by name turns Size Wise on", p1.entries.find((e) => e.key === "eSj")?.size_wise, true);
eq("3a an every-size line answers every size", p1.entries.find((e) => e.key === "eRib")?.sizes.map((z) => z.size_id), ["zS", "zM"]);
eq("3b …and leaves an every-size entry's Size Wise alone", p1.entries.find((e) => e.key === "eRib")?.size_wise, undefined);

// ── 2. Blank cells only ──
const p2 = sampleFabricBomFill(
  [entry({ key: "e1", panels: [{ coordinate_id: TOP, component_id: "body" }], size_wise: true, sizes: [{ size_id: "zS", grams: "175", length: "", table_width: "" }] })],
  sample([fabric({ weights: [body] })]),
  ctx(),
);
eq("2a a typed gram stands; only the blank length and width are filled", p2.entries[0]?.sizes, [
  { size_id: "zS", length: "70", table_width: "50" },
]);
eq("2b an entry with figures keeps its Size Wise", p2.entries[0]?.size_wise, undefined);

// ── 3c. Unknown size name ──
const p3 = sampleFabricBomFill([entry({ key: "e1" })], sample([fabric({ weights: [{ ...body, size_name: "3XL" }] })]), ctx());
eq("3c a size the order does not sell is reported", p3.notes.some((n) => n.includes("3XL on the sample is not on this order")), true);

// ── 4. No double allocation ──
const p4 = sampleFabricBomFill(
  [entry({ key: "e1" })],
  sample([fabric({ weights: [{ ...body, component_ids: ["body", "sleeve"] }] })]),
  ctx({ panelTakenElsewhere: (_k, _s, p) => p.component_id === "sleeve" }),
);
eq("4a a panel on another entry is left there", p4.entries[0]?.panels, [{ coordinate_id: TOP, component_id: "body" }]);

// ── 5. No entry for the structure ──
const p5 = sampleFabricBomFill([entry({ key: "e1" })], sample([fabric({ structure_id: RIB, structure_name: "RIB", weights: [ribW] })]), ctx());
eq("5a nothing invented", [p5.entries.length, p5.routes.length], [0, 0]);
eq("5b the reason is said, short, without the sample's name", p5.notes[0], "RIB: pick its fabric on the Components tab, then fill again");

// ── 6. The route ──
const proc = (process_id: string) => ({ process_id, name: process_id });
const p6 = sampleFabricBomFill(
  [entry({ key: "e1" })],
  sample([fabric({ knitting_rated: true, process_loss_pct: 8, processes: [proc("dye"), proc("compact"), proc("wash")] })]),
  ctx(),
);
eq("6a knitting priced as a rate becomes Step 1; stages pinned where the master says", p6.routes[0]?.steps, [
  { process_id: "knit", stage_id: "grey" },
  { process_id: "dye", stage_id: "dyed" },
  { process_id: "compact", stage_id: "dyed" },
  { process_id: "wash", stage_id: "dyed" },
]);
eq("6b the process loss is said, never split into steps", p6.notes.some((n) => n.startsWith("Loss % (SINGLE JERSEY): the sample has 8% for the whole route")), true);
const p6b = sampleFabricBomFill(
  [entry({ key: "e1" })],
  sample([fabric({ processes: [proc("dye")] })]),
  ctx({ routeBlocked: () => "has_steps" }),
);
eq("6c an operator's route stands, silently", [p6b.routes.length, p6b.notes.length], [0, 0]);
eq("6d an unclassified first step has no Stage to inherit", stepStages(["wash", "dye"], ctx().stagesOf), [null, "dyed"]);
eq("6e a bought roll gets no knitting step", sampleFabricBomFill([entry({ key: "e1" })], sample([fabric({ is_direct: true, knitting_rated: true, processes: [proc("dye")] })]), ctx()).routes[0]?.steps.map((s) => s.process_id), ["dye"]);
{
  // 0941 (Part D): a DIRECT costing marks every fabric direct to price it by its typed
  // ₹/kg — that is not "bought in", so the planner is told the route is not on the sample.
  const pa = sampleFabricBomFill([entry({ key: "e1" })], sample([fabric({ is_direct: false, priced_all_in: true, knitting_rated: false, processes: [] })]), ctx());
  eq("6i a Direct costing's fabric is not called a bought roll", pa.notes.some((n) => n.includes("bought as a finished roll")), false);
  eq("6j it says the route is not on the sample", pa.notes.some((n) => n.includes("priced as one ₹ / kg on a Direct costing")), true);
  eq("6k and no knitting step is assumed", pa.routes.length, 0);
}

eq("6f a yarn mix needs nothing doing, so it is not said", sampleFabricBomFill([entry({ key: "e1" })], sample([fabric({ yarns: [{ item_id: "y", name: "30S", mix_pct: 100 }] })]), ctx()).notes, []);
eq("6g the sample is named once, for the heading", p5.sampleLabels, ["SMP/1"]);

// ── 7. The cloth the order names, onto a seeded line (2026-11-16) ──
const decls = [
  { style_ref_no: "ST1", coordinate_id: TOP, component_id: "body", fabric_category_id: SJ, item_id: "fab-sj" },
  { style_ref_no: "ST1", coordinate_id: TOP, component_id: "neck", fabric_category_id: RIB, item_id: "fab-rib" },
  { style_ref_no: "ST1", coordinate_id: null, component_id: "cuff", fabric_category_id: RIB, item_id: "fab-rib2" },
];
eq("7a the panel's own declaration names the cloth", declaredFabricItem(decls, "st1", SJ, TOP, "body"), "fab-sj");
eq("7b another structure's item is never taken", declaredFabricItem(decls, "ST1", SJ, TOP, "neck"), null);
eq("7c a part-less structure with two cloths is no answer", declaredFabricItem(decls, "ST1", RIB, null, null), null);
const fabs = [
  { id: "fab-sj", category_id: SJ },
  { id: "fab-rib", category_id: RIB, inactive: true },
];
eq("7d an active fabric of the line's structure is taken", seedFabricItemOk("fab-sj", SJ, fabs), true);
eq("7e an inactive one, or one of another structure, is ignored", [seedFabricItemOk("fab-rib", RIB, fabs), seedFabricItemOk("fab-sj", RIB, fabs)], [false, false]);

if (failed) {
  console.error(`\ncheck:sample-fabric-fill — ${failed} failed`);
  process.exit(1);
}
console.log("\ncheck:sample-fabric-fill — all vectors hold");
