/**
 * Vectors for the Material BOM explosion grain (`lib/orders/bom-explosion/exploder.ts`).
 *
 * Run: `npm run check:bom-explosion` (tsx, not `--experimental-strip-types`: the
 * module imports through the `@/` alias, which Node's ESM resolver refuses and
 * tsx reads out of tsconfig — the same reason `check-bom-requirement.mts` says).
 *
 * ## THE TWO THINGS THIS FILE EXISTS TO PROVE
 *
 *  1. **The client's 28 permutations collapse.** A grouping key is a SET, so the
 *     order tokens are typed in carries no information. If the collapse is not
 *     asserted it is an opinion, and the five duplicate rows are free to drift
 *     apart the first time somebody edits one of them.
 *  2. **THE BRIDGE IS FAITHFUL.** Every stored `requirement_basis` maps to an
 *     axis set, and that mapping is only safe if the set describes exactly the
 *     grain the basis already emits. So §4 runs the REAL `productionSlices` over
 *     a real fixture and checks that the axis set partitions its output one row
 *     per key — no coarser (rows would merge) and no finer (rows would split).
 *     A comment claiming that would prove nothing; this runs it.
 *
 * Every vector here was made to FAIL first.
 */

import {
  AXES,
  axesAvailable,
  axesOfBasis,
  basisForAxes,
  canonicalAxes,
  groupKeyFor,
  isRefusal,
  labelFor,
  parseAxes,
  rowCountFor,
  serializeAxes,
  type Axis,
} from "@/lib/orders/bom-explosion/exploder";
import {
  CLIENT_GRAIN_MATRIX,
  COMBINATION_LOCKED_HINT,
  menuRows,
  COMBINATION_UNLOCKED_HINT,
  EXTRA_SERVED,
  namesCombination,
  blockedRows,
  servedRows,
} from "@/lib/orders/bom-explosion/client-matrix";
import {
  productionSlices,
  isRefusal as isEngineRefusal,
  REQUIREMENT_BASES,
  type ApprovalRow,
  type AssortSizeRow,
  type ComboRow,
  type OrderProductionInput,
  type RequirementBasis,
} from "@/lib/orders/material-bom/requirement";
import {
  orderAxesOf,
  producibleGrains,
  slicesForAxes,
} from "@/lib/orders/bom-explosion/compose";

let failed = 0;

function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed++;
    console.error(
      `FAIL  ${label}\n      expected ${JSON.stringify(expected)}\n      actual   ${JSON.stringify(actual)}`,
    );
  } else {
    console.log(`ok    ${label}`);
  }
}

/** Asserts a value is NOT something — for the wrong answers a plausible
 *  implementation would give. Same helper `check-bom-requirement.mts` carries. */
function refute(label: string, actual: unknown, notExpected: unknown) {
  const same = JSON.stringify(actual) === JSON.stringify(notExpected);
  if (same) {
    failed++;
    console.error(`FAIL  ${label}\n      must not equal ${JSON.stringify(notExpected)}`);
  } else {
    console.log(`ok    ${label}`);
  }
}

function refusalOf(v: unknown): string | null {
  return isRefusal(v) ? v.refused : null;
}

// ---------------------------------------------------------------------------
// 1. Canonical form — the collapse is structural
// ---------------------------------------------------------------------------

console.log("§1  canonical form");

check("axes sort into AXES order, not the order typed", canonicalAxes(["size", "colour"]), [
  "colour",
  "size",
]);
check("...and the reverse gives the identical list", canonicalAxes(["colour", "size"]), [
  "colour",
  "size",
]);
check(
  "#4 and #10 are ONE grain, which is the whole dedup argument",
  serializeAxes(["style_ref", "colour", "size"]),
  serializeAxes(["style_ref", "size", "colour"]),
);
check("a repeated axis is not a finer grain", canonicalAxes(["colour", "colour"]), ["colour"]);
check(
  "the stored form is lowercase and +-joined",
  serializeAxes(["colour", "style_ref"]),
  "style_ref+colour",
);
/* THE WHOLE-ORDER GRAIN IS THE ABSENCE OF AXES, not a seventh axis called
   "order". A token of its own would have to be special-cased by every reader. */
check("no axes serializes to empty, never to 'order'", serializeAxes([]), "");
refute("...emphatically not 'order'", serializeAxes([]), "order");

console.log("\n§2  parsing — refuses, never throws");

check("a stored grain round-trips", parseAxes("style_ref+colour"), ["style_ref", "colour"]);
check("parsing canonicalises too", parseAxes("size+colour"), ["colour", "size"]);
check("empty is the whole order, not a refusal", parseAxes(""), []);
check("null is the whole order too", parseAxes(null), []);
check("case and padding are tolerated on the way in", parseAxes(" STYLE_REF + COLOUR "), [
  "style_ref",
  "colour",
]);
check(
  "an unknown token REFUSES with a sentence",
  refusalOf(parseAxes("style_ref+banana")),
  '"banana" is not a split this order can be exploded by',
);
/* THE SPEC'S PARSER THREW HERE. A throw inside this pipeline takes the screen
   down; a refusal prints in one cell and names what to fix. */
refute("...it does not fall back to the whole order", parseAxes("banana"), []);
check(
  "a display label is NOT a stored grain, and says so rather than half-matching",
  refusalOf(parseAxes("Style / Order Color")),
  '"style / order color" is not a split this order can be exploded by',
);

console.log("\n§3  labels are DERIVED — one direction only");

check(
  "the client's #19 reads back exactly",
  labelFor(["style_ref", "colour", "size"]),
  "Style / Order Color / Order Size",
);
check(
  "#24 is the same label, because it is the same grain",
  labelFor(["style_ref", "size", "colour"]),
  "Style / Order Color / Order Size",
);
check("#12", labelFor(["style_ref"]), "Style");
check("#28", labelFor(["country"]), "Country");
check("#26", labelFor(["trim_colour", "colour"]), "Order Color / Combination");
check("#16", labelFor(["style_ref", "country", "colour", "size"]),
  "Style / Order Color / Order Size / Country");
/* NAMED, never blank — a blank cell and "the whole order" must not look alike. */
check("#1 is named", labelFor([]), "Whole order");

console.log("\n§4  the client's 28 permutations, as sets");

/**
 * The matrix, transcribed. `null` marks a token this schema cannot resolve, so
 * the row is counted as unavailable rather than silently dropped — the whole
 * point of enumerating it here is that the gaps are visible.
 */
type Perm = { n: number; axes: Axis[] | null };
const PERMUTATIONS: Perm[] = [
  { n: 1, axes: [] },
  { n: 2, axes: ["style_ref"] },
  { n: 3, axes: ["style_ref", "colour"] },
  { n: 4, axes: ["style_ref", "colour", "size"] },
  { n: 5, axes: ["style_ref", "size"] },
  { n: 6, axes: ["style_ref", "trim_colour"] },
  { n: 7, axes: ["style_ref", "trim_colour", "colour"] },
  { n: 8, axes: ["style_ref", "trim_colour", "size"] },
  { n: 9, axes: ["style_ref", "colour", "trim_colour"] },
  { n: 10, axes: ["style_ref", "size", "colour"] },
  { n: 11, axes: null }, // Style / Pack Ref No / Combination
  { n: 12, axes: ["style_ref"] },
  { n: 13, axes: ["style_ref", "trim_colour"] },
  { n: 14, axes: ["style_ref", "trim_colour", "colour"] },
  { n: 15, axes: null }, // Style Ref No / Combination / Pack Ref No
  { n: 16, axes: ["style_ref", "country", "colour", "size"] },
  { n: 17, axes: ["style_ref", "colour"] },
  { n: 18, axes: ["style_ref", "colour", "trim_colour"] },
  { n: 19, axes: ["style_ref", "colour", "size"] },
  { n: 20, axes: ["style_ref", "colour", "size", "trim_colour"] },
  { n: 21, axes: ["style_ref", "colour", "size"] }, // + Order No, constant in one BOM
  { n: 22, axes: ["style_ref", "size"] },
  { n: 23, axes: ["style_ref", "size", "trim_colour"] },
  { n: 24, axes: ["style_ref", "size", "colour"] },
  { n: 25, axes: null }, // Style Ref No / Pack Ref No
  { n: 26, axes: ["trim_colour", "colour"] },
  { n: 27, axes: null }, // Combination / Pack Ref No
  { n: 28, axes: ["country"] },
];

check("the matrix is transcribed in full", PERMUTATIONS.length, 28);

const resolvable = PERMUTATIONS.filter((p) => p.axes !== null);
check("four permutations have no Pack Ref No to resolve", 28 - resolvable.length, 4);

const distinct = new Set(resolvable.map((p) => serializeAxes(p.axes as Axis[])));
/* 24 resolvable rows over TWELVE distinct grains — counted by this assertion,
   not by hand. The first hand count said eleven and was wrong, which is the
   argument for the assertion existing: the duplicates the client's own table
   flags (#10, #24), the ones it does not (#9=#7, #18=#14, #21=#19), and every
   `Style` row collapsing onto its `Style Ref No` twin (this schema carries one
   style axis, `garment_order_amendment_styles.style_ref_no`) are more than a
   reader can hold in their head. */
check("24 resolvable permutations are 12 distinct grains", distinct.size, 12);
refute("...they are emphatically not 24 different things", distinct.size, 24);

const keyOf = (n: number) => serializeAxes(PERMUTATIONS.find((p) => p.n === n)!.axes as Axis[]);
check("#9 is #7", keyOf(9), keyOf(7));
check("#10 is #4", keyOf(10), keyOf(4));
check("#18 is #14", keyOf(18), keyOf(14));
check("#24 is #19", keyOf(24), keyOf(19));
check("#21 is #19 once the constant Order No is dropped", keyOf(21), keyOf(19));
check("#2 is #12 — one style axis on this schema", keyOf(2), keyOf(12));
/* AND THE ONES THAT ARE GENUINELY DIFFERENT STAY DIFFERENT. A dedup that
   collapses too far is the same defect pointing the other way. */
refute("#19 is not #22 — dropping the colour is a different grain", keyOf(19), keyOf(22));
refute("#16 is not #19 — the destination divides", keyOf(16), keyOf(19));
refute("#26 is not #3 — the trim colour is its own axis", keyOf(26), keyOf(3));

console.log("\n§5  an unavailable axis REFUSES rather than bucketing");

check("an available grain says so", axesAvailable(["style_ref", "colour"]), true);
/* PACK IS AVAILABLE SINCE 2026-12-02 — it reads the Quantities row's Pack Type. The
   "never one silent bucket" guarantee moved to the engine: an order with no Pack Type
   typed is refused by name (§9), not grouped into one row that looks like a split. */
check("Pack Ref No is an available axis", axesAvailable(["style_ref", "pack"]), true);

console.log("\n§6  grouping keys — NULL is a value, and it is not 'any'");

const slice = (over: Record<string, string | null> = {}) => ({
  style_ref_no: null,
  combo: null,
  size_id: null,
  item_color_id: null,
  country_id: null,
  ...over,
});

check(
  "a name is compared upper-cased and trimmed, as the engine compares it",
  groupKeyFor(["colour"], slice({ combo: " white " })),
  groupKeyFor(["colour"], slice({ combo: "WHITE" })),
);
check(
  "an id is compared verbatim",
  groupKeyFor(["size"], slice({ size_id: "SZ-1" })),
  "size:SZ-1",
);
/* THE SPEC SUBSTITUTED 'any' FOR A MISSING VALUE, and 'any' is a legal colour
   name — so a garment genuinely coloured ANY would key identically to one with
   no colour at all. NULL is encoded as an empty field and compared. */
refute(
  "a null colour does not key the same as a colour named ANY",
  groupKeyFor(["colour"], slice({ combo: null })),
  groupKeyFor(["colour"], slice({ combo: "ANY" })),
);
refute(
  "...nor the same as one named NONE",
  groupKeyFor(["colour"], slice({ combo: null })),
  groupKeyFor(["colour"], slice({ combo: "NONE" })),
);
/* AXES NOT IN THE GRAIN ARE NOT READ. `productionSlices` keeps `style_ref_no`
   on a size-wise row only where the order has ONE style, as provenance — so a
   key that read whatever was non-null would group a one-style order by style
   and a two-style order not, which is a grain that changes with the data. */
check(
  "a field outside the grain does not divide",
  groupKeyFor(["size"], slice({ size_id: "SZ-1", style_ref_no: "TSH-001" })),
  groupKeyFor(["size"], slice({ size_id: "SZ-1", style_ref_no: "TSH-002" })),
);
check("an empty grain gives one key for everything", groupKeyFor([], slice({ combo: "WHITE" })), "");
check(
  "...so every slice lands in one row",
  rowCountFor([], [slice({ combo: "WHITE" }), slice({ combo: "NAVY" })]),
  1,
);
check(
  "and a colour grain gives one row per colour",
  rowCountFor(["colour"], [slice({ combo: "WHITE" }), slice({ combo: "NAVY" }), slice({ combo: "WHITE" })]),
  2,
);

// ---------------------------------------------------------------------------
// 7. THE BRIDGE — the axis set must describe what the basis already emits
// ---------------------------------------------------------------------------

console.log("\n§7  the bridge from the six stored bases");

const S1 = "TSH-001";
const S2 = "TSH-002";
const SZ_S = "11111111-1111-1111-1111-111111111111";
const SZ_M = "22222222-2222-2222-2222-222222222222";
const CT_US = "aaaaaaaa-0000-0000-0000-000000000001";
const CT_CH = "aaaaaaaa-0000-0000-0000-000000000002";

const approval = (qty: number, combo: string, ref: string): ApprovalRow => ({
  style_ref_no: ref,
  combo,
  qty,
  approval_qty: 0,
});
const comboRow = (combo: string, ref: string): ComboRow => ({ style_ref_no: ref, combo });
const assort = (
  size: string,
  qty: number,
  combo: string,
  ref: string,
  country: string | null = null,
): AssortSizeRow => ({ style_ref_no: ref, combo, size_id: size, qty, country_id: country });

/**
 * TWO STYLES AND TWO COLOURS, on purpose.
 *
 * A one-style fixture cannot tell `{size}` from `{style_ref, size}` — the
 * opportunistic `style_ref_no` is populated in both and every key agrees. That
 * is exactly the confusion §6's "a field outside the grain does not divide"
 * vector is about, so the fixture has to be able to catch it.
 */
const ORDER: OrderProductionInput = {
  excessPct: 0,
  rejectionPct: 0,
  rejectionRuleChosen: false,
  tiers: null,
  approvals: [
    approval(300, "WHITE", S1),
    approval(200, "NAVY", S1),
    approval(240, "WHITE", S2),
  ],
  combos: [comboRow("WHITE", S1), comboRow("NAVY", S1), comboRow("WHITE", S2)],
  assortSizes: [
    assort(SZ_S, 100, "WHITE", S1, CT_US),
    assort(SZ_M, 200, "WHITE", S1, CT_CH),
    assort(SZ_S, 80, "NAVY", S1, CT_US),
    assort(SZ_M, 120, "NAVY", S1, CT_CH),
    assort(SZ_S, 90, "WHITE", S2, CT_US),
    assort(SZ_M, 150, "WHITE", S2, CT_CH),
  ],
  sizeNames: { [SZ_S]: "S", [SZ_M]: "M" },
  countryNames: { [CT_US]: "USA", [CT_CH]: "CHINA" },
};

for (const basis of REQUIREMENT_BASES) {
  const slices = productionSlices(basis as RequirementBasis, ORDER);
  if (isEngineRefusal(slices)) {
    failed++;
    console.error(`FAIL  fixture cannot produce '${basis}': ${slices.refused}`);
    continue;
  }
  const axes = axesOfBasis(basis as RequirementBasis);

  /* ONE KEY PER SLICE, EXACTLY. Fewer keys than slices means the axis set is
     COARSER than the basis — two rows the engine emits separately would merge,
     and a requirement would be understated. More is impossible (a key is a
     function of the slice), so this single equality is the whole proof. */
  check(
    `'${basis}' -> {${axes.join(", ") || "no axes"}} partitions its own slices 1:1`,
    rowCountFor(axes, slices),
    slices.length,
  );
}

/* AND THE SETS ARE DISTINCT FROM EACH OTHER, or the bridge would map two bases
   onto one grain and a stored row would change meaning. `size` and `country`
   are the pair most at risk: both collapse the colour axis and both carry an
   opportunistic style. */
const bridged = REQUIREMENT_BASES.map((b) => serializeAxes(axesOfBasis(b as RequirementBasis)));
check("the six bases map to six distinct grains", new Set(bridged).size, REQUIREMENT_BASES.length);

/* THE ONE THAT LOOKS LIKE A DETAIL. `colour` keys on (style, combo) and not on
   combo alone — WHITE exists under both styles in this fixture with different
   targets, and collapsing them would let one style's white absorb the other's. */
check("'colour' is {style_ref, colour}, never {colour}", serializeAxes(axesOfBasis("colour")), "style_ref+colour");
const colourSlices = productionSlices("colour", ORDER);
check(
  "...which the fixture proves: two styles' WHITE stay apart",
  isEngineRefusal(colourSlices) ? -1 : rowCountFor(["colour"], colourSlices),
  2,
);
refute(
  "...so a {colour}-only grain would have merged them and understated the requirement",
  isEngineRefusal(colourSlices) ? -1 : rowCountFor(["colour"], colourSlices),
  isEngineRefusal(colourSlices) ? -1 : colourSlices.length,
);

/*
 * WHAT §7'S 1:1 TEST CANNOT PROVE, said out loud.
 *
 * A partition count only catches an axis set that is too COARSE — rows the
 * engine emits separately merging into one, which understates a requirement.
 * Too FINE is unreachable: a key is a function of the slice, so there can never
 * be more keys than slices. That asymmetry is the right way round (coarse is the
 * direction that loses money), but it means `size -> {size}` and
 * `size -> {style_ref, size}` BOTH pass §7, because the `size` basis never
 * divides by style and its opportunistic `style_ref_no` is null the moment an
 * order has two.
 *
 * So the choice is evidenced directly instead: on a TWO-STYLE order the size
 * rows carry no style at all. That is `primarySlices`' own rule — "the STYLE is
 * kept only where the order has one... a row keyed to a style the operator did
 * not ask to split by would imply a division that was never requested" — and it
 * is why `{size}` is the honest description and `{style_ref, size}` would be a
 * grain this basis has never had.
 */
const sizeSlices = productionSlices("size", ORDER);
check(
  "on a two-style order, size rows carry NO style — so style is not one of its axes",
  isEngineRefusal(sizeSlices) ? null : sizeSlices.map((s) => s.style_ref_no),
  [null, null],
);
check(
  "...and there are two of them, one per size, colours collapsed",
  isEngineRefusal(sizeSlices) ? -1 : sizeSlices.length,
  2,
);

/* EVERY AXIS IS REACHABLE FROM SOME BASIS, except the two that are not stored
   yet. If this ever drops, an axis exists that nothing can produce. */
const reachable = new Set(REQUIREMENT_BASES.flatMap((b) => axesOfBasis(b as RequirementBasis)));
check(
  "the axes no stored basis reaches are exactly trim_colour and pack",
  AXES.filter((a) => !reachable.has(a)),
  ["trim_colour", "pack"],
);

// ---------------------------------------------------------------------------
// 8. The composer — a grain PRODUCES the rows it names
// ---------------------------------------------------------------------------

console.log("\n§8  the composer");

/** Total across a produced grain. Every grain must total the same order. */
function totalOf(v: ReturnType<typeof slicesForAxes>): number | null {
  if (isRefusal(v) || isEngineRefusal(v as never)) return null;
  return (v as { qty: number }[]).reduce((a, s) => a + s.qty, 0);
}

const ORDER_TOTAL = 740; // 300 + 200 + 240, the fixture's approvals

/*
 * THE PLAN TABLE IS CHECKED, NOT TRUSTED.
 *
 * `PLANS` claims that a given grain is reachable by a given (basis, tick) pair.
 * That claim was measured against the real engine before it was written down,
 * and this re-measures it: the rows a plan produces must be partitioned 1:1 by
 * the grain it advertises. A table asserting its own correctness in a comment
 * would be worth nothing — this is the same argument §7 makes for the bridge.
 */
for (const axes of producibleGrains()) {
  const label = serializeAxes(axes) || "(whole order)";
  const rows = slicesForAxes(axes, axes.includes("pack") ? withPacks(ORDER) : ORDER);
  if (isRefusal(rows)) {
    failed++;
    console.error(`FAIL  '${label}' should be producible: ${rows.refused}`);
    continue;
  }
  check(`'${label}' rows are partitioned 1:1 by the grain they claim`, rowCountFor(axes, rows), rows.length);
  /* AND EVERY GRAIN TOTALS THE SAME ORDER. This is the invariant the whole
     requirement suite leans on hardest: a finer cut must not create or lose
     pieces, or two attributes would disagree about one order. */
  check(`'${label}' totals the order`, totalOf(rows), ORDER_TOTAL);
}

/* THE GRAIN COUNTS, so a partition that is technically 1:1 but the wrong SIZE
   is caught. The fixture is 2 styles x (2,1) colourways x 2 sizes x 2 countries. */
const rowsOf = (axes: Axis[]) => {
  const r = slicesForAxes(axes, ORDER);
  return isRefusal(r) ? -1 : r.length;
};
check("{} is one row", rowsOf([]), 1);
check("{style_ref} is 2 — one per style", rowsOf(["style_ref"]), 2);
check("{size} is 2 — colours collapsed", rowsOf(["size"]), 2);
check("{country} is 2 — one per destination", rowsOf(["country"]), 2);
check("{style_ref, colour} is 3 — WHITE under two styles stays apart", rowsOf(["style_ref", "colour"]), 3);
check("{style_ref, size} is 4 — the client's #5 / #22", rowsOf(["style_ref", "size"]), 4);
check("{size, country} is 4", rowsOf(["size", "country"]), 4);
check("{style_ref, colour, size} is 6", rowsOf(["style_ref", "colour", "size"]), 6);
/* THE CLIENT'S #16, the one grain this module composes rather than delegates.
   Each of the 6 colour-size rows ships to exactly one destination in this
   fixture (S -> USA, M -> CHINA), so refining by country does not multiply. */
check("{style_ref, colour, size, country} is 6 — each size ships to one place", rowsOf(["style_ref", "colour", "size", "country"]), 6);

/* AND IT REALLY CARRIES THE DESTINATION, rather than passing the count by
   accident with a null in every row. */
const matrix = slicesForAxes(["style_ref", "colour", "size", "country"], ORDER);
check(
  "...and every row names its destination",
  isRefusal(matrix) ? null : matrix.every((s) => !!s.country_id),
  true,
);
check(
  "...labelled through to the country",
  isRefusal(matrix) ? null : matrix[0].label,
  "TSH-001 · WHITE · S · USA",
);

console.log("\n§9  a grain that cannot be produced REFUSES by name");

/* NO PACK TYPE TYPED: it still builds — one "(no pack type)" row, the whole order. */
const pkNone = slicesForAxes(["pack"], ORDER);
check(
  "Pack Ref No with no Pack Type typed builds one labelled row",
  isRefusal(pkNone) ? pkNone.refused : pkNone.map((s) => s.label),
  ["(no pack type)"],
);
check("...holding the whole order", totalOf(pkNone), totalOf(slicesForAxes([], ORDER)));

/* PACK REF NO SPLITS BY THE QUANTITIES ROW'S PACK TYPE (2026-12-02). The fixture's
   destinations are given two pack types — USA rows "SOLID", CHINA rows "5PCS PACK" —
   so the split must follow the destination's own pieces and sum back to the order. */
function withPacks(o: OrderProductionInput): OrderProductionInput {
  return {
    ...o,
    assortSizes: o.assortSizes.map((a) => ({
      ...a,
      pack_type: a.country_id === CT_US ? "solid " : "5PCS PACK",
    })),
  };
}
const ORDER_PK = withPacks(ORDER);
const pkTotal = totalOf(slicesForAxes([], ORDER_PK));
const pk = slicesForAxes(["pack"], ORDER_PK);
check("#19 Pack Ref No: one row per Pack Type", isRefusal(pk) ? pk.refused : pk.length, 2);
check("...case and spaces folded (\"solid \" is SOLID)", isRefusal(pk) ? null : pk.map((s) => s.label).sort(), ["5PCS PACK", "SOLID"]);
check("...and the rows sum to the order", totalOf(pk), pkTotal);
const pkc = slicesForAxes(["colour", "pack"], ORDER_PK);
check("#20 Pack Ref No / Order Color: colour × pack", isRefusal(pkc) ? pkc.refused : pkc.length, 4);
check("...summing to the order", totalOf(pkc), pkTotal);
const pks = slicesForAxes(["size", "pack"], ORDER_PK);
check("#21 Pack Ref No / Order Size sums to the order", totalOf(pks), pkTotal);
const pkcs = slicesForAxes(["colour", "size", "pack"], ORDER_PK);
check("#22 Pack Ref No / Order Color / Order Size sums to the order", totalOf(pkcs), pkTotal);
check(
  "...and every row is distinctly keyed",
  isRefusal(pkcs) ? null : new Set(pkcs.map((s) => s.key)).size === pkcs.length,
  true,
);
/* {colour} ALONE — the client's #26, DECIDED AND SERVED on 2026-08-27. It used
   to refuse by name, on the argument that a colourway belongs to a style and
   collapsing WHITE across two styles lets one absorb the other's target. The
   argument is still correct about a TARGET; it is not correct about a PURCHASE,
   which is what this engine feeds — the red thread bought for two styles is one
   cone. Nothing absorbs anything because the groups are SUMMED, which is what
   §14 below asserts against the fixture's own numbers. */
check("colour-across-styles now produces", refusalOf(slicesForAxes(["colour"], ORDER)), null);
refute(
  "...and it is NOT the same partition as {style_ref, colour}",
  rowsOf(["colour"]),
  rowsOf(["style_ref", "colour"]),
);
check(
  "an unreachable grain names itself",
  refusalOf(slicesForAxes(["style_ref", "country"], ORDER)),
  "Style / Country is not a split this order can be exploded by yet",
);

/* TRIM COLOUR IS NOT AN ORDER AXIS. It is applied per BOM LINE by `colourSplits`
   downstream, so a grain carrying it must produce the same ORDER rows as the
   same grain without it — otherwise the trim colour would divide twice. */
check(
  "trim_colour does not divide the order",
  orderAxesOf(["style_ref", "colour", "trim_colour"]),
  ["style_ref", "colour"],
);
check(
  "...so it produces the same rows",
  rowsOf(["style_ref", "colour", "trim_colour"] as Axis[]),
  rowsOf(["style_ref", "colour"]),
);

console.log("\n§10  the size tick is IDEMPOTENT — a size crossed with itself is not a grain");

/*
 * THE DEFECT THIS SECTION EXISTS FOR (found by probe, 2026-08-23, fixed the same
 * day). `size` and `combination` are already one row per size, and the per-row
 * tick split them AGAIN: "WHITE · S · S", "WHITE · S · M", "WHITE · M · S",
 * "WHITE · M · M". Every pair is identical on (style_ref_no, combo, size_id,
 * country_id), so `uq_mba_req_slice` refuses the second insert and the SAVE dies
 * on a constraint name — after the screen has already drawn the doubled rows.
 *
 * Reachable because neither basis left the system when it left the MENU on
 * 2026-08-21: both are live CHECK values documented to keep resolving, and the
 * tick is stored per slice, independently of the basis.
 */
for (const basis of ["size", "combination"] as RequirementBasis[]) {
  const plain = productionSlices(basis, ORDER);
  const ticked = productionSlices(basis, ORDER, undefined, () => true);
  check(
    `'${basis}' already IS the size grain, so the tick adds nothing`,
    isEngineRefusal(ticked) ? null : ticked,
    isEngineRefusal(plain) ? null : plain,
  );
  refute(
    `...it does not square the size axis on '${basis}'`,
    isEngineRefusal(ticked) ? -1 : ticked.length,
    isEngineRefusal(plain) ? -1 : plain.length * 2,
  );
}

/* THE TICK STILL WORKS WHERE THE GRAIN LACKS SIZE — the guard must be narrow, or
   it would silently disable the feature. These two are the engine's own
   documented equivalences and they must survive it. */
const orderTicked = productionSlices("order", ORDER, undefined, () => true);
check(
  "'order' + tick still IS the size basis",
  isEngineRefusal(orderTicked) ? null : orderTicked.map((s) => [s.label, s.qty]),
  (() => {
    const s = productionSlices("size", ORDER);
    return isEngineRefusal(s) ? null : s.map((x) => [x.label, x.qty]);
  })(),
);
const colourTicked = productionSlices("colour", ORDER, undefined, () => true);
check(
  "'colour' + tick still IS the combination basis",
  isEngineRefusal(colourTicked) ? null : colourTicked.map((s) => [s.label, s.qty]),
  (() => {
    const s = productionSlices("combination", ORDER);
    return isEngineRefusal(s) ? null : s.map((x) => [x.label, x.qty]);
  })(),
);

/* THE GUARD AND THE AXIS MODEL MUST AGREE. `requirement.ts` holds the list of
   size-grain bases as a literal to avoid an import cycle, so this is what stops
   the two declarations drifting: the tick is a no-op on EXACTLY the bases whose
   axis set contains `size`. */
for (const basis of REQUIREMENT_BASES) {
  const b = basis as RequirementBasis;
  const hasSize = axesOfBasis(b).includes("size");
  const plain = productionSlices(b, ORDER);
  const ticked = productionSlices(b, ORDER, undefined, () => true);
  const unchanged =
    JSON.stringify(isEngineRefusal(plain) ? null : plain) ===
    JSON.stringify(isEngineRefusal(ticked) ? null : ticked);
  check(`the tick is a no-op on '${basis}' exactly when its axes hold size`, unchanged, hasSize);
}

// ---------------------------------------------------------------------------
// 11. The legacy NAME for a grain (0455 · 0456)
// ---------------------------------------------------------------------------

console.log("\n§11  basisForAxes — a grain's legacy name, where it has one");

/*
 * `material_bom_amendment_requirements.basis` is CHECKed against the six legacy
 * names, so this function is what decides whether a requirement row can carry
 * one. 0456 made the column NULLABLE rather than widening its vocabulary — a
 * column holding two vocabularies would let `'colour'` and `'style_ref+colour'`
 * mean the same thing while comparing unequal.
 */

/* THE ROUND TRIP IS EXACT. `basisForAxes` is derived from `BASIS_AXES` rather
   than hand-written, so this asserts the derivation rather than a second table —
   the day the two disagreed, a stored row would change meaning. */
for (const basis of REQUIREMENT_BASES) {
  const b = basis as RequirementBasis;
  check(`'${basis}' -> axes -> '${basis}'`, basisForAxes(axesOfBasis(b)), b);
}

/* AND ORDER DOES NOT MATTER, because the lookup canonicalises both sides. */
check("a grain typed in any order still finds its name", basisForAxes(["size", "colour", "style_ref"]), "combination");

/* A COMPOSED GRAIN HAS NO NAME, and that is the normal case rather than a gap —
   these were not expressible before the set model. Returning null is what makes
   0456's nullable column necessary. */
check("#16 has no legacy name", basisForAxes(["style_ref", "colour", "size", "country"]), null);
check("{style_ref, size} has no legacy name either", basisForAxes(["style_ref", "size"]), null);
check("{size, country} likewise", basisForAxes(["size", "country"]), null);
/* THE WHOLE-ORDER GRAIN DOES HAVE ONE, and it is not null — a distinction that
   matters because `[]` is falsy-looking and `basis` is what old readers use. */
check("the whole-order grain is named 'order'", basisForAxes([]), "order");
refute("...and is emphatically not nameless", basisForAxes([]), null);

/* HOW THE SEVENTEEN PRODUCIBLE GRAINS SPLIT. Six carry a legacy name and eleven do
   not, which is exactly the set 0456's nullable `basis` exists to hold. It was
   nine and three until the four coarsened colour grains joined on 2026-08-27, and
   seven until the four pack grains joined on 2026-12-02 — none of which has a
   legacy name, because none was expressible before. */
const named = producibleGrains().filter((g) => basisForAxes(g) !== null);
check("six producible grains carry a legacy name", named.length, 6);
check("...and eleven do not", producibleGrains().length - named.length, 11);

/* -------------------------------------------------------------------------
   THE CLIENT'S 22-ROW ATTRIBUTE LIST

   `client-matrix.ts` claims a mapping from the client's numbered list onto the
   grains this engine produces. A mapping table is worth exactly what the
   assertion behind it is worth - the lesson `PLANS` records one file over - so
   every claim it makes is re-derived here against the real `producibleGrains()`.

   The assertion that earns its place is the LAST one: it is what makes deleting
   a working grain to "match the client's list" fail a check rather than a
   purchase order.
   ------------------------------------------------------------------------- */

check("the client's list is 22 rows", CLIENT_GRAIN_MATRIX.length, 22);

/* NUMBERED 1..22 WITH NO GAPS AND NO REPEATS. The whole point of carrying the
   client's own S.No is that a conversation about "#19" resolves to one row; a
   duplicated or missing number silently breaks that. */
check(
  "S.No runs 1..22 exactly once each",
  CLIENT_GRAIN_MATRIX.map((r) => r.sno).sort((a, b) => a - b),
  Array.from({ length: 22 }, (_, i) => i + 1),
);

/* EVERY ROW ANSWERS, one way or the other. A row with neither a grain nor a
   reason is the state that file exists to make impossible - it reads as
   "handled" in a table and does nothing on screen. */
/* EVERY ROW IS EXPRESSIBLE. Since "enable all" every row carries real axes —
   `blocked` now says whether the engine can BUILD it, not whether it can be
   named. A row with no axes could not be stored at all, so the menu would
   accept the click and write NULL. */
check(
  "every row carries real axes",
  CLIENT_GRAIN_MATRIX.filter((r) => !Array.isArray(r.axes)).length,
  0,
);
/* AND EVERY ROW'S AXES ARE AXES. A typo here compiles (the array is typed) but
   `parseAxes` would refuse the stored value on the way back. */
for (const r of CLIENT_GRAIN_MATRIX) {
  check(
    `#${r.sno} names only real axes`,
    r.axes.every((a) => (AXES as readonly string[]).includes(a)),
    true,
  );
}

/* ALL TWENTY-TWO PRODUCE — thirteen until 2026-08-27, seventeen once the client's
   #26 decision landed, and the five pack rows since 2026-12-02, when `pack` began
   reading the Quantities row's Pack Type. */
check("all twenty-two of the client's rows produce", servedRows().length, 22);
check("...and none is blocked", blockedRows().length, 0);
/* FIVE OF THE THIRTEEN CARRY `trim_colour` and produce their base grain's rows.
   Counted so that reclassifying one back to "blocked" — the mistake this file
   already made once — fails here rather than silently removing an option. */
check("five produce via the line, not the order", CLIENT_GRAIN_MATRIX.filter((r) => r.downstream).length, 5);

/* EVERY BLOCKED ROW SAYS SOMETHING OF ITS OWN. A refusal that does not name its
   cause sends the operator to the wrong screen. */
for (const r of blockedRows()) {
  check(`#${r.sno} names a reason`, r.reason.length > 20, true);
}

/* EVERY SERVED ROW IS REALLY PRODUCIBLE - asserted against the engine's own plan
   table, not against a second copy of it. This is the claim that would rot
   first: a plan removed from `PLANS` leaves this table pointing at a grain
   nothing can build, and the screen would offer it. */
const producibleKeys = new Set(producibleGrains().map((g) => serializeAxes(g)));
/* COMPARED AT ORDER LEVEL, because that is the grain the engine plans by.
   `trim_colour` is stripped by `orderAxesOf` on its way in (asserted in §9), so
   testing the raw axes would fail all five `downstream` rows and read as five
   missing options. */
for (const r of servedRows()) {
  check(
    `#${r.sno} "${r.label}" is a grain the engine produces`,
    producibleKeys.has(serializeAxes(orderAxesOf(r.axes))),
    true,
  );
}

/*
 * THE ASSERTION THAT MAKES "ENABLE ALL" SAFE.
 *
 * Every row the matrix calls blocked must REFUSE when the engine is asked for
 * it — not return rows. A refusal prints a sentence the operator can act on; a
 * silent collapse to a coarser grain returns a smaller row count and a total
 * that looks entirely correct, which is the partial-explosion failure
 * `requirement.ts` opens its header with.
 *
 * MADE TO FAIL FIRST, and it genuinely did: before `compose.ts` learned to
 * refuse a dropped axis, `["trim_colour"]` PRODUCED 1 ROW rather than refusing,
 * because `orderAxesOf` stripped the token and matched the whole-order plan.
 * Five of the client's rows would have shipped that number.
 */
/* THE FULL FIXTURE §4 ALREADY BUILDS — a real order with combos, sizes,
   approvals and countries. Asking these grains of an EMPTY order would prove
   nothing: everything refuses for want of data, so the collapse this guards
   against would hide inside a refusal that happens to be right. */
for (const r of blockedRows()) {
  const out = slicesForAxes(r.axes, ORDER);
  check(`#${r.sno} "${r.label}" REFUSES rather than collapsing`, isRefusal(out), true);
}

/* NO TWO SERVED ROWS ARE THE SAME GRAIN. Two client rows resolving to one grain
   would put one option in the dropdown twice under two names. */
const servedKeys = servedRows().map((r) => serializeAxes(orderAxesOf(r.axes)));
/* THE FIVE `downstream` ROWS DELIBERATELY DUPLICATE five others at order level —
   #10 "Style / Combination" plans exactly what #6 "Style" plans. So the distinct
   count is 13 - 5 = 8, and asserting THAT rather than uniqueness is what keeps
   the duplication intentional instead of merely tolerated. */
check("the twenty-two cover sixteen distinct order grains", new Set(servedKeys).size, 16);

/* THE ENGINE SERVES NINE AND THE CLIENT NAMED EIGHT - and the ninth is kept.
   `producibleGrains()` must be EXACTLY the served rows plus `EXTRA_SERVED`:
   nothing offered that no row claims, and nothing claimed that is not offered.
   MADE TO FAIL FIRST by emptying `EXTRA_SERVED`, which reported the
   {style_ref, colour, size, country} grain as unaccounted for. */
const accounted = new Set([...servedKeys, ...EXTRA_SERVED.map((e) => serializeAxes(e.axes))]);
check("every producible grain is accounted for", [...producibleKeys].filter((k) => !accounted.has(k)), []);
check("...and nothing accounted for is unproducible", [...accounted].filter((k) => !producibleKeys.has(k)), []);
check("the ninth grain is retained by decision, not by accident", EXTRA_SERVED.length, 1);

/*
 * THE COMBINATION BUTTON'S GATE (client 2026-08-26).
 *
 * The screen enables the Combination cell only where the chosen grain names
 * `trim_colour`, and that is the ONLY thing distinguishing five of the client's
 * rows from five others — "Style / Combination" plans exactly what "Style"
 * plans. So the set of rows that unlock the button is asserted here rather than
 * left to a predicate in a 5,000-line screen: if the matrix stops marking a row
 * `downstream`, or a row gains the token by a copy-paste, the count moves and
 * this fails.
 *
 * `downstream` and "names trim_colour" must be the SAME set. They are two
 * statements of one fact — the flag is what the matrix documents, the token is
 * what the screen tests — and a row carrying one without the other would either
 * enable a button on a grain with no panels or disable it on one with them.
 */
const namesTrimColour = CLIENT_GRAIN_MATRIX.filter((r) => r.axes.includes("trim_colour"));
check("five client rows unlock the Combination button", namesTrimColour.length, 5);
check(
  "...and they are exactly the rows marked downstream",
  namesTrimColour.map((r) => r.sno),
  CLIENT_GRAIN_MATRIX.filter((r) => r.downstream).map((r) => r.sno),
);
/* AND NO OTHER ROW DOES. Named individually rather than counted, because a
   count of five is satisfied by the wrong five. */
check(
  "the unlocking rows are #5, #10, #11, #12, #13",
  namesTrimColour.map((r) => r.sno),
  [5, 10, 11, 12, 13],
);

/*
 * THE ATTRIBUTE TOOLTIP AND THE BUTTON'S REFUSAL ARE ONE FACT.
 *
 * The cell explains the rule, the button explains its own refusal, and both read
 * `namesCombination` and the two sentences from `client-matrix`. Asserted
 * because the failure is silent and directional: a tooltip saying "pick a
 * Combination attribute" beside a button refusing for some OTHER reason sends
 * the operator to change a field that was already right.
 */
for (const r of CLIENT_GRAIN_MATRIX) {
  check(
    `#${r.sno} agrees with its own axes about Combination`,
    namesCombination(r.axes),
    r.axes.includes("trim_colour"),
  );
}
/* NULL IS NOT A COMBINATION — an unanswered line must take the LOCKED sentence,
   not crash and not read as unlocked. `combinationsBlocked` answers "choose an
   Attribute first" ahead of this, but the tooltip has no such ordering and asks
   the question directly. */
check("an unanswered grain does not name a Combination", namesCombination(null), false);
check("...nor does an empty one", namesCombination([]), false);
/* THE TWO SENTENCES ARE DIFFERENT AND BOTH SAY SOMETHING. Two identical hints
   would render the tooltip useless while looking wired up. */
refute("the two hints are not the same sentence", COMBINATION_LOCKED_HINT, COMBINATION_UNLOCKED_HINT);
check("the locked hint names the thing to pick", COMBINATION_LOCKED_HINT.includes("Combination"), true);
check("the unlocked hint names the button", COMBINATION_UNLOCKED_HINT.includes("button"), true);

/*
 * THE MENU'S OPTION VALUES MUST BE UNIQUE.
 *
 * A `<Select>` renders through `Combobox`, which keys its rows by option VALUE.
 * Two rows naming one grain therefore produce two children with one key, and
 * React's own warning says such children may be *duplicated or omitted* — a menu
 * that can silently drop or swap a row, which is how a click lands on an
 * Attribute nobody chose. Reported by the client 2026-08-26 with the console
 * error attached: `g:pack`, from #18 "Pack" and #19 "Pack Ref No", which this
 * file had already documented as a harmless collision. It was not harmless.
 *
 * MADE TO FAIL FIRST by clearing #18's `foldedInto`, which reports g:pack twice.
 */
const menuValues = menuRows().map((r) => serializeAxes(r.axes));
check("no two offered rows share a grain", new Set(menuValues).size, menuValues.length);
/* AND THE NINTH GRAIN DOES NOT COLLIDE WITH ONE EITHER — it is appended to the
   same list from a different source, which is exactly how the first collision
   arrived. */
const withExtra = [...menuValues, ...EXTRA_SERVED.map((e) => serializeAxes(e.axes))];
check("...nor with the ninth grain", new Set(withExtra).size, withExtra.length);

/* A FOLDED ROW IS STILL IN THE MATRIX, and still means what it meant. Folding is
   a MENU decision: the row keeps its axes so a stored value still resolves, and
   keeps its S.No so "#18" still names something. */
check("one row is folded away", CLIENT_GRAIN_MATRIX.length - menuRows().length, 1);
for (const r of CLIENT_GRAIN_MATRIX.filter((x) => x.foldedInto !== undefined)) {
  const target = CLIENT_GRAIN_MATRIX.find((x) => x.sno === r.foldedInto);
  check(`#${r.sno} folds into a row that exists`, !!target, true);
  /* AND INTO ONE THAT MEANS THE SAME THING. Folding a row into a DIFFERENT grain
     would hide an option and silently redirect anyone looking for it. */
  check(
    `#${r.sno} folds into the same grain`,
    serializeAxes(target?.axes ?? []),
    serializeAxes(r.axes),
  );
  /* THE TARGET IS NOT ITSELF FOLDED, or both vanish from the menu. */
  check(`#${r.sno}'s target is offered`, target?.foldedInto, undefined);
}

/*
 * EVERY ATTRIBUTE THE MENU OFFERS MUST REACH A SURFACE.
 *
 * The nested Attribute grid — the ONLY place No. of Items and Per Pieces can be
 * typed since 2026-08-21 — used to be gated on `requirement_basis`, the six-name
 * legacy alias. `basisForAxes` returns null for every other grain, the gate read
 * the stored "" as falsy, and the grid returned null: no rows, no caption, no
 * sentence. SIXTEEN of the twenty-two Attributes were dead that way, and the
 * screen still demanded the figure they had nowhere to enter.
 *
 * So the rule is not "does this grain have a legacy name" — most do not, and that
 * is fine — but "is there a path that produces rows or NAMES a refusal". Anything
 * else is a dead end the operator cannot diagnose.
 *
 * MADE TO FAIL FIRST by reinstating the old test — a grain with no legacy name
 * resolving to nothing rather than falling through to `slicesForAxes`. It reports
 * SIXTEEN dead Attributes, which is 22 minus the six that carry a legacy name
 * (#1, #2, #6, #7, #9, #14) and is the exact scale of what was broken.
 *
 * Eight of those sixteen were the real loss — the five naming `trim_colour`, #8
 * `Style / Order Size`, #16 `Country / Country Size` and the ninth grain: all
 * PRODUCIBLE, all silently unusable. The other eight (the four
 * `colour`-without-`style` rows and the four remaining `pack` rows) are refused
 * either way, and legitimately, because they refuse BY NAME — which is the whole
 * distinction this vector draws.
 */
for (const row of [
  ...menuRows().map((r) => ({ what: `#${r.sno} "${r.label}"`, axes: r.axes })),
  ...EXTRA_SERVED.map((e) => ({ what: "the ninth grain", axes: e.axes })),
]) {
  const out = basisForAxes(row.axes)
    ? productionSlices(basisForAxes(row.axes) as RequirementBasis, ORDER)
    : slicesForAxes(row.axes, ORDER);
  /* ROWS OR A SENTENCE — never null, never silence. */
  const reaches = isRefusal(out) ? out.refused.length > 10 : out.length > 0;
  check(`${row.what} reaches a surface`, reaches, true);
}

/* AND THE NAMELESS ONES REALLY DO PRODUCE — the half the old gate killed. Named
   individually rather than counted, because a count is satisfied by the wrong
   set, and these eight are the exact Attributes that were dead. */
for (const axes of [
  ["trim_colour"],
  ["style_ref", "trim_colour"],
  ["style_ref", "size"],
  ["size", "country"],
  ["style_ref", "colour", "size", "country"],
] as Axis[][]) {
  check(`${labelFor(axes)} has no legacy name`, basisForAxes(axes), null);
  const out = slicesForAxes(axes, ORDER);
  check(`...and still produces rows`, isRefusal(out) ? 0 : out.length > 0, true);
}

/* -------------------------------------------------------------------------
 * A COLOUR GRAIN ON A SINGLE-STYLE ORDER (client 2026-08-27, screenshot 2510)
 *
 * "Order No / Order Color / Order Size" — the client matrix #4 — was refused on
 * an ordinary BOM. The block is `colour_needs_style`: the same white under two
 * styles is two different requirements. That argument needs TWO STYLES to be
 * true, and most garment orders carry one.
 *
 * THESE VECTORS WERE MADE TO FAIL FIRST: against the engine before the fix,
 * every "EXPLODES" line below reported the refusal sentence instead of null.
 * ------------------------------------------------------------------------- */
console.log("\n\u00a713  a single-style order WIDENS its colour grain (keys preserved)");

/* The same fixture with the second style removed. Nothing else changes, so any
   difference below is the style count and only the style count. */
const ORDER_1S: OrderProductionInput = {
  ...ORDER,
  approvals: ORDER.approvals.filter((a) => a.style_ref_no === S1),
  combos: ORDER.combos.filter((c) => c.style_ref_no === S1),
  assortSizes: ORDER.assortSizes.filter((a) => a.style_ref_no === S1),
};
const ONE_STYLE_TOTAL = 500; // 300 WHITE + 200 NAVY, S1 only

/* THE MULTI-STYLE CASE NO LONGER REFUSES — it coarsens (2026-08-27). These two
   asserted the refusal until that decision; they are kept pointing the other way
   rather than deleted, so a revert of `COARSENED` fails here instead of quietly
   removing four of the operator's options. */
check("two styles: Order Color / Order Size produces", refusalOf(slicesForAxes(["colour", "size"], ORDER)), null);
check("two styles: Order Color alone produces", refusalOf(slicesForAxes(["colour"], ORDER)), null);

/* One style: the same grains produce rows. This is the reported bug. */
check("one style: Order Color / Order Size EXPLODES", refusalOf(slicesForAxes(["colour", "size"], ORDER_1S)), null);
check("one style: Order Color EXPLODES", refusalOf(slicesForAxes(["colour"], ORDER_1S)), null);

/* ...and produces EXACTLY the widened grain, which is what makes widening safe
   rather than merely permissive. */
const c1 = slicesForAxes(["colour", "size"], ORDER_1S);
const c2 = slicesForAxes(["style_ref", "colour", "size"], ORDER_1S);
check(
  "one style: the SAME partition as Style / Order Color / Order Size",
  isRefusal(c1) || isRefusal(c2) ? "refused" : c1.length === c2.length,
  true,
);
check(
  "...and the same rows, key for key",
  isRefusal(c1) || isRefusal(c2)
    ? "refused"
    : c1.every(
        (s, i) =>
          groupKeyFor(["style_ref", "colour", "size"], s) ===
          groupKeyFor(["style_ref", "colour", "size"], c2[i]!),
      ),
  true,
);

/* THE PARTS STILL SUM TO THE ORDER. A widened grain with a different total is
   the partial-explosion failure this engine exists to prevent. */
check("one style: Order Color / Order Size sums to the order", totalOf(c1), ONE_STYLE_TOTAL);
check("one style: Order Color sums to the order", totalOf(slicesForAxes(["colour"], ORDER_1S)), ONE_STYLE_TOTAL);

/* WIDENING ONLY WHERE THE WIDER GRAIN HAS A PLAN (2026-12-02, "check every attribute").
   {colour, country} would widen to {style_ref, colour, country}, which no plan
   produces — this vector used to assert it was REFUSED, so the client's #15
   "Country / Order Color" (served in the matrix) refused on every single-style order,
   i.e. on all 35 live plans. It now falls through to COARSENED and is summed from the
   full matrix, as a multi-style order already was. */
check(
  "one style: Country / Order Color is served, not refused",
  refusalOf(slicesForAxes(["colour", "country"], ORDER_1S)),
  null,
);
check(
  "one style: Country / Order Color sums to the order",
  totalOf(slicesForAxes(["colour", "country"], ORDER_1S)),
  ONE_STYLE_TOTAL,
);
/* -------------------------------------------------------------------------
   §14  COLOUR ACROSS STYLES SUMS — the client's #26, decided 2026-08-27
   -------------------------------------------------------------------------

   THE ONE VECTOR THAT MATTERS IS WHITE. The fixture carries WHITE under BOTH
   styles — 300 under S1 and 240 under S2 — so an implementation that ABSORBS
   returns 300 or 240 and one that SUMS returns 540. That is the entire
   difference between the rule this reverses and the rule it installs, and no
   other row in the fixture can tell them apart: NAVY exists under one style, so
   it reads 200 either way.

   MADE TO FAIL FIRST against `coarsenTo` returning `first.qty` instead of the
   sum: WHITE came back 300 and the total 500, both of which look like perfectly
   ordinary quantities. Nothing else in the suite moved.
   ------------------------------------------------------------------------- */
console.log("\n\u00a714  colour across styles SUMS rather than absorbing");

const COARSE_TOTAL = 740; // 300 S1/WHITE + 200 S1/NAVY + 240 S2/WHITE

function bySlice(axes: Axis[]): Record<string, number> {
  const out = slicesForAxes(axes, ORDER);
  if (isRefusal(out)) return { REFUSED: -1 };
  const m: Record<string, number> = {};
  for (const s of out) m[s.label] = (m[s.label] ?? 0) + s.qty;
  return m;
}

const byColour = bySlice(["colour"]);
check("WHITE is ONE row carrying both styles' quantity", byColour.WHITE, 540);
refute("...not one style's absorbing the other", byColour.WHITE, 300);
refute("...and not the other way round", byColour.WHITE, 240);
check("NAVY exists under one style and is unchanged", byColour.NAVY, 200);
check("{colour} is two rows, not three", Object.keys(byColour).length, 2);

/* CONSERVATION, on every coarsened grain. A regrouping that loses or duplicates
   a garment is the failure this whole module is written to prevent, and it is
   invisible on any single row. */
const sumOf = (axes: Axis[]) =>
  Object.values(bySlice(axes)).reduce((t, v) => t + v, 0);
for (const g of [
  ["colour"],
  ["colour", "size"],
  ["colour", "country"],
  ["colour", "size", "country"],
] as Axis[][]) {
  check(`${labelFor(g)} still sums to the order`, sumOf(g), COARSE_TOTAL);
}

/* THE FINER GRAINS, ROW BY ROW. WHITE/S is 100 under S1 and 90 under S2. */
const byColourSize = bySlice(["colour", "size"]);
check("WHITE \u00b7 S sums both styles' smalls", byColourSize["WHITE \u00b7 S"], 190);
check("WHITE \u00b7 M sums both styles' mediums", byColourSize["WHITE \u00b7 M"], 350);
check("NAVY \u00b7 S is S1's alone", byColourSize["NAVY \u00b7 S"], 80);
check("{colour, size} is four rows", Object.keys(byColourSize).length, 4);

/* A DROPPED AXIS IS NULLED, not carried from whichever member sorted first —
   a row covering two styles must not print one style's name as provenance. */
const colourRows = slicesForAxes(["colour"], ORDER);
check(
  "a coarsened row names no style",
  isRefusal(colourRows) ? "refused" : colourRows.every((s) => s.style_ref_no === null),
  true,
);
check(
  "...and every row is distinctly keyed",
  isRefusal(colourRows) ? -1 : new Set(colourRows.map((s) => s.key)).size,
  2,
);

/* THE SINGLE-STYLE PATH IS UNTOUCHED. It widens rather than coarsens, so its
   rows keep the engine's own keys — which is what per-slice overrides are stored
   against. This asserts the two paths stayed separate. */
const oneStyleColour = slicesForAxes(["colour"], ORDER_1S);
check(
  "a single-style order still widens, keeping its style",
  isRefusal(oneStyleColour) ? "refused" : oneStyleColour.every((s) => s.style_ref_no === S1),
  true,
);

console.log(failed === 0 ? "\nAll BOM explosion vectors pass." : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
