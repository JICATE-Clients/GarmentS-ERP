/**
 * check:costing-read — `applyTechPack` (doc/sample/ai-costing-implementation-plan.md, Part A).
 * No API key, no database: the reader's ANSWER is given, and what it does to an unsaved
 * costing draft is asserted.
 *
 *  §1  hand-made vectors — the rules (fill blanks only, match or list, sizes);
 *  §2  THE REAL TECH PACK 1000143743 CLCC327 (fixtures/tech-pack-clcc327.json), against
 *      the factory's REAL master names (2026-11-27) — the vocabulary, the size-chart
 *      estimate, and the checks a costing person needs before saving;
 *  §3  the second, 1000143660 TSE327 (youth): two parts on one BOM line, a sleeve from
 *      the CB neck, armhole for bicep, 5/6 ↔ 5/6YRS, brand / technique words on labels.
 *
 *   npx tsx scripts/check-costing-read.mts
 */
import { readFileSync } from "node:fs";
import { applyTechPack, matchOne } from "../lib/sales/costing-read/apply";
import { estimateFromChart } from "../lib/sales/costing-read/estimate";
import type { TechPack } from "../lib/sales/costing-read/types";
import type { CostingDraft } from "../lib/sales/sample-costing/types";

let failed = 0;
const ok = (cond: boolean, what: string) => {
  if (cond) return;
  failed++;
  console.error(`  FAIL  ${what}`);
};

const garmentProcesses = [
  { id: "p-print", name: "PRINTING", garment_kind: "embellishment" as const, standard_rate: 6 },
  { id: "p-emb", name: "EMBROIDERY", garment_kind: "embellishment" as const, standard_rate: null },
  { id: "p-app", name: "APPLIQUE EMBROIDERY", garment_kind: "embellishment" as const, standard_rate: null },
];

const base = (fabrics: { key: string; id: string; name: string }[] = [{ key: "f1", id: "fab-sj", name: "SINGLE JERSEY" }]): CostingDraft =>
  ({
    header: { costing_mode: "direct" } as CostingDraft["header"],
    pieces: [{ key: "pc1", piece_name: "GARMENT", coordinate_id: null, cmt: "", cmt_direct: true, lines: [], testing_cost: "", bank_cost: "" }],
    fabrics: fabrics.map((f) => ({ key: f.key, fabric_id: f.id, quality: f.name, yarn_rate: "", yarns: [], knitting_rate: "", dyeing_rate: "", finishing_rate: "", process_loss_pct: "", is_direct: true, direct_rate: "529", processes: [] })),
    weights: [],
    trims: [],
    quotes: {},
    extras: [],
  }) as unknown as CostingDraft;

const empty = (): TechPack => ({
  product: { number: null, name: null, description: null, season: null, colours: [], buyer: null },
  style_name: null,
  sizes: [],
  components: [],
  measurements: { unit: null, sample_size: null, points: [] },
  trims: [],
  processes: [],
  construction: [],
  rates: [],
  uncertain: [],
  notes: null,
});
const pack = (over: Partial<TechPack>): TechPack => ({ ...empty(), ...over });

console.log("check:costing-read");

// ---------------------------------------------------------------- §1 the rules
{
  const components = [
    { id: "c-front", name: "FRONT BODY" },
    { id: "c-sleeve", name: "SLEEVE" },
    { id: "c-hood", name: "HOOD" },
  ];
  const trims = [
    { id: "t-label", name: "MAIN LABEL" },
    { id: "t-poly", name: "POLY BAG" },
  ];
  const ctx = { components, trims, garmentProcesses, styleSizes: ["S", "M", "L", "XL"] };

  ok(matchOne("Front body", components)?.id === "c-front", "1a exact (case/space-insensitive) match");
  ok(matchOne("Pocket", components) === null, "1b an unknown name matches nothing");
  ok(matchOne("BODY", [{ id: "a", name: "FRONT BODY" }, { id: "b", name: "BACK BODY" }]) === null, "1c an ambiguous name matches nothing");

  // Size-wise grams when the printed sizes are the style's.
  {
    const { draft, report } = applyTechPack(base(), pack({ components: [{ name: "Front body", role: "front", fabric: "Single jersey 180 GSM", gsm: 180, grams: null, grams_by_size: [{ size: "s", grams: 26 }, { size: "M", grams: 30 }, { size: "L", grams: 36 }] }] }), ctx);
    const rows = draft.weights.filter((w) => w.component_ids.includes("c-front"));
    ok(rows.length === 3 && rows.find((w) => w.size_name === "M")?.weight_g === "30", "1d one row per printed size, M = 30 g");
    ok(rows.find((w) => w.size_name === "S")?.weight_g === "26", "1e a lower-case printed size maps to the style's S");
    ok(rows.every((w) => w.fabric_key === "f1" && w.gsm === "180"), "1f the only fabric, the printed GSM");
    ok(report.filled.length === 3 && report.unmatched.length === 0 && report.warnings.length === 0, "1g three filled, nothing else said");
  }
  // Printed sizes partly off the style: the style's are used, the rest are said.
  {
    const { draft, report } = applyTechPack(base(), pack({ components: [{ name: "Sleeve", role: "sleeve", fabric: null, gsm: null, grams: null, grams_by_size: [{ size: "M", grams: 4 }, { size: "3XL", grams: 6 }] }] }), ctx);
    const rows = draft.weights.filter((w) => w.component_ids.includes("c-sleeve"));
    ok(rows.length === 1 && rows[0].size_name === "M" && rows[0].weight_g === "4", "1h only the style's size is written");
    ok(report.info.some((i) => i.includes("3XL")), "1i the off-style size is said");
  }
  // Never overwrite what was typed.
  {
    const d = base();
    d.weights = [{ key: "w1", piece_key: "pc1", fabric_key: "f1", component_ids: ["c-hood"], size_name: null, weight_g: "12", length_cm: "", width_cm: "", gsm: "", wastage_pct: "" }];
    const { draft, report } = applyTechPack(d, pack({ components: [{ name: "Hood", role: "hood", fabric: null, gsm: null, grams: 18, grams_by_size: [] }] }), ctx);
    ok(draft.weights[0].weight_g === "12" && report.kept.length === 1 && report.filled.length === 0, "1j a typed weight is kept, and said");
  }
  // A ZERO is not a value — the PLM template trap.
  {
    const { draft, report } = applyTechPack(base(), pack({ components: [{ name: "Hood", role: "hood", fabric: null, gsm: 250, grams: 0, grams_by_size: [{ size: "M", grams: 0 }] }], trims: [{ name: "Main label", qty_per_garment: 0, unit: null }], rates: [{ what: "Printing", rate: 0, unit: null }] }), ctx);
    ok(draft.weights.length === 0, "1k a 0 g weight writes nothing");
    ok(draft.trims[0]?.qty === "", "1l a 0 consumption writes no quantity");
    ok(!report.unmatched.some((u) => u.startsWith("Price")) && !report.filled.some((f) => f.startsWith("Rate")), "1m a $0.00 price is ignored");
  }
  // Processes: the master's standard rate pre-fills; a printed price fills a blank rate.
  {
    const { draft } = applyTechPack(base(), pack({ processes: [{ name: "Screen print", kind: "embellishment" }, { name: "Embroidery", kind: "embellishment" }], rates: [{ what: "Embroidery", rate: 9.5, unit: "pc" }] }), ctx);
    const lines = draft.pieces[0].lines;
    ok(lines.find((l) => l.process_id === "p-print")?.rate === "6", "1n 'Screen print' is PRINTING, at its standard rate");
    ok(lines.find((l) => l.process_id === "p-emb")?.rate === "9.5", "1o a printed price fills a blank process rate");
  }
}

// ---------------------------------------------------------------- §2 the real tech pack
{
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/tech-pack-clcc327.json", import.meta.url), "utf8")) as TechPack & { _about?: string };
  delete fixture._about;
  const tp = fixture as TechPack;

  // The factory's masters as they stood on 2026-11-27 (components by short name).
  const components = ["FRONT BODY", "BACK BODY", "SLEEVE", "NECK", "NECK TAPE", "SIDE PANELS", "BOTTOM RIB", "CUFF", "POCKET", "WAIST ROPE", "COLLAR", "ZIPPER BINDING", "ALL BODY", "HOOD", "HOOD INNER", "LOWER POCKET", "WAISTBAND", "APPLIQUE", "UPPER POCKET", "NECK  BINDING", "GARMENT"].map((n, i) => ({ id: `c${i}`, name: n }));
  const id = (n: string) => components.find((c) => c.name === n)!.id;
  const trims = ["LABEL / COPYRIGHT LABEL", "LABEL / MAIN & SIZE", "LABEL / MAIN & SIZE / PRINTED / CUT & SEAL", "LABEL / MAIN & SIZE LABEL", "LABEL / MONTH LABEL", "LABEL / SIZE LABEL / PRINTED / NO FOLD", "LABEL / WASHCARE LABEL"].map((n, i) => ({ id: `t${i}`, name: n }));
  const ctx = (styleName: string) => ({
    components,
    trims,
    garmentProcesses,
    styleSizes: ["S", "M", "L", "XL"],
    style: { name: styleName, description: null },
  });
  const fabrics = [
    { key: "fj", id: "fab-sj", name: "SINGLE JERSEY" },
    { key: "fr", id: "fab-rib", name: "1X1 LYCRA RIB" },
  ];

  // The estimate itself, M: body 2 panels + 2 sleeves at 250 GSM; folded neck rib at 315.
  const est = estimateFromChart(tp);
  const bodyM = est.get(0)?.find((e) => e.size === "M");
  const ribM = est.get(1)?.find((e) => e.size === "M");
  ok(!!bodyM && Math.abs(bodyM.grams - 283.7) < 0.6, `2a MAIN BODY M estimates ≈ 283.7 g (got ${bodyM?.grams})`);
  ok(!!ribM && Math.abs(ribM.grams - 12.6) < 0.3, `2b RIB 1X1 M estimates ≈ 12.6 g (got ${ribM?.grams})`);
  ok(!est.has(2), "2c the neck tape / half moon is not sized from the chart");
  ok(!!bodyM?.working.includes("sleeves"), "2d the body's working shows its sleeves");

  const { draft, report } = applyTechPack(base(fabrics), tp, ctx("FR10000587"));
  const w = (comp: string, size: string) => draft.weights.find((x) => x.component_ids.includes(id(comp)) && x.size_name === size);

  // The buyer's words land on OUR masters, by role.
  ok(w("ALL BODY", "M")?.weight_g === "283.7", `2e MAIN BODY → ALL BODY, M = 283.7 g (got ${w("ALL BODY", "M")?.weight_g})`);
  ok(w("ALL BODY", "M")?.fabric_key === "fj", "2f …cut from SINGLE JERSEY");
  ok(w("NECK", "M")?.fabric_key === "fr" && !!w("NECK", "M")?.weight_g, "2g RIB 1X1 → NECK, from 1X1 LYCRA RIB");
  ok(!draft.weights.some((x) => x.component_ids.includes(id("NECK TAPE"))), "2h no invented weight for the neck tape");
  ok(report.unmatched.some((u) => u.startsWith("NECK TAPE (tech pack: BNT AND HALF MOON)") && u.includes("type it")), "2i …it is asked for instead");
  ok(draft.weights.every((x) => Number(x.weight_g) > 0), "2j not one 0 g weight from the 0.00 cells");
  ok(report.filled.filter((f) => f.includes("ESTIMATED from the size chart")).length === 8, "2k every filled weight says it is an estimate (2 parts × 4 style sizes)");
  ok(report.info.some((i) => i.includes("XS") && i.includes("3XL")), "2l XS, XXL, 3XL are off this style, and said");

  // Trims: one answer or none.
  ok(draft.trims.some((t) => t.item_id === trims.find((x) => x.name === "LABEL / WASHCARE LABEL")!.id), "2m CARE LABEL → LABEL / WASHCARE LABEL");
  ok(report.unmatched.some((u) => u.startsWith('Trim "MAIN LABEL": 3 items fit')), "2n MAIN LABEL fits three label items — listed, not guessed");
  ok(report.unmatched.some((u) => u.startsWith('Process "ARTWORK')), "2o artwork with no technique is not turned into a process");

  // Checks first.
  ok(report.warnings.some((x) => x.includes("this costing's style is FR10000587")), "2p the wrong style is caught");
  ok(report.warnings.some((x) => x.includes("CLCC227")), "2q the document contradicting itself is said");
  ok(report.warnings.some((x) => x.includes("components.1.gsm")), "2r the reader's unsure fields are said");
  ok(report.info.some((i) => i.startsWith("Construction") && i.includes("coverstitch")), "2s the construction notes are kept for the CMT rate");

  const right = applyTechPack(base(fabrics), tp, ctx("CLCC327 RAMONE TS L"));
  ok(!right.report.warnings.some((x) => x.includes("this costing's style is")), "2t on its own style, no wrong-file warning");
}

// ---------------------------------------------------------------- §3 the second real tech pack
// 1000143660 TSE327 WDY SS PRM T — a youth tee. What it added to the reader: one BOM line
// naming two parts, a sleeve measured from the centre-back neck, no bicep (armhole
// instead), youth sizes (5/6 ↔ our 5/6YRS), and labels carrying technique and brand words.
{
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/tech-pack-tse327.json", import.meta.url), "utf8")) as TechPack & { _about?: string };
  delete fixture._about;
  const tp = fixture as TechPack;
  const components = ["FRONT BODY", "BACK BODY", "SLEEVE", "NECK", "NECK TAPE", "BOTTOM RIB", "COLLAR", "ALL BODY", "HOOD", "NECK  BINDING"].map((n, i) => ({ id: `c${i}`, name: n }));
  const id = (n: string) => components.find((c) => c.name === n)!.id;
  const trims = ["LABEL / COPYRIGHT LABEL", "LABEL / MAIN & SIZE", "LABEL / MAIN & SIZE / PRINTED / CUT & SEAL", "LABEL / MAIN & SIZE LABEL", "LABEL / WASHCARE LABEL", "SEWING THREAD / COTTON / 3 PLY", "SEWING THREAD / EPIC / 3 PLY", "SEWING THREAD / POLYSTER / 3 PLY", "SEWING THREAD / WRAPING THREAD / 3 PLY"].map((n, i) => ({ id: `t${i}`, name: n }));
  const fabrics = [
    { key: "fj", id: "fab-sj", name: "SINGLE JERSEY" },
    { key: "fr", id: "fab-rib", name: "1X1 LYCRA RIB" },
  ];

  const est = estimateFromChart(tp);
  const body = est.get(0)?.find((e) => e.size === "7/8");
  const band = est.get(2)?.find((e) => e.size === "7/8");
  ok(!!body && Math.abs(body.grams - 120.1) < 0.4, `3a Main Body 7/8 ≈ 120.1 g with sleeves (got ${body?.grams})`);
  ok(!!body?.working.includes("−½×") && !!body?.working.includes("2×armhole"), "3b the sleeve is the CB-neck length less ½ across-shoulder, 2 × armhole wide");
  ok(!!band && Math.abs(band.grams - 9.0) < 0.2, `3c Neck Band 7/8 ≈ 9.0 g (got ${band?.grams})`);
  const small = est.get(0)?.find((e) => e.size === "2");
  ok(!!small && !small.working.includes("sleeves"), "3d size 2 (no sleeve columns given) is body-only, not guessed");

  const { draft, report } = applyTechPack(base(fabrics), tp, { components, trims, garmentProcesses, styleSizes: ["4YRS", "5/6YRS", "7/8YRS", "9/10YRS"], style: { name: "FR10000587", description: null } });
  const w = (comp: string, size: string) => draft.weights.find((x) => x.component_ids.includes(id(comp)) && x.size_name === size);
  ok(w("ALL BODY", "7/8YRS")?.weight_g === "120.1", `3e Main Body → ALL BODY on our 7/8YRS = 120.1 g (got ${w("ALL BODY", "7/8YRS")?.weight_g})`);
  ok(!!w("NECK", "5/6YRS") && w("NECK", "5/6YRS")?.fabric_key === "fr", "3f Neck Band → NECK on 5/6YRS, from 1X1 LYCRA RIB");
  ok(!draft.weights.some((x) => x.component_ids.includes(id("NECK TAPE"))) && report.unmatched.some((u) => u.startsWith("NECK TAPE (tech pack: BNT)")), "3g BNT is its own part — NECK TAPE, asked for, not given the body's weight");
  ok(report.info.some((i) => i.includes("11/12") && i.includes("13/14")), "3h sizes beyond the style are said");
  ok(draft.trims.some((t) => t.item_id === trims.find((x) => x.name === "LABEL / COPYRIGHT LABEL")!.id), "3i PIXAR COPYRIGHT LABEL → LABEL / COPYRIGHT LABEL (the brand word is not ours)");
  ok(report.unmatched.some((u) => u.startsWith('Trim "HEAT TRANSFER MAIN LABEL" — closest: LABEL / MAIN & SIZE')), "3j a heat-transfer main label is offered its closest items, not matched");
  ok(report.unmatched.some((u) => u.startsWith('Trim "THREAD": 4 items fit')), "3k THREAD fits four thread items — listed");
  ok(!report.warnings.some((x) => x.includes("CLCC")) && report.warnings.some((x) => x.includes("this costing's style is FR10000587")), "3l only this pack's own checks are raised");
}

if (failed) {
  console.error(`check:costing-read — ${failed} failed`);
  process.exit(1);
}
console.log("check:costing-read — all passed");
