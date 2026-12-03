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
import { fillAnswers, isAnswered } from "../lib/sales/costing-read/answers";
import type { TechPack, TechPackReport } from "../lib/sales/costing-read/types";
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
    header: { costing_mode: "calculated" } as CostingDraft["header"],
    pieces: [{ key: "pc1", piece_name: "GARMENT", coordinate_id: null, cmt: "", cmt_direct: true, lines: [], testing_cost: "", bank_cost: "" }],
    fabrics: fabrics.map((f) => ({ key: f.key, fabric_id: f.id, quality: f.name, yarn_rate: "", yarns: [], knitting_rate: "", dyeing_rate: "", finishing_rate: "", process_loss_pct: "", is_direct: true, direct_rate: "529", processes: [] })),
    weights: [],
    trims: [],
    quotes: {},
    extras: [],
  }) as unknown as CostingDraft;

const empty = (): TechPack => ({
  product: { number: null, name: null, description: null },
  style_name: null,
  sizes: [],
  components: [],
  measurements: { unit: null, sample_size: null, points: [] },
  trims: [],
  processes: [],
  construction: [],
  rates: [],
  picture: [],
  uncertain: [],
  notes: null,
});
const pack = (over: Partial<TechPack>): TechPack => ({ ...empty(), ...over });

const asked = (r: TechPackReport, label: string) => r.asks.find((q) => q.label === label);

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
    ok(report.filled.length === 1 && report.asks.length === 0 && report.warnings.length === 0, "1g one line for the part, nothing else said or asked");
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
    ok(!report.info.some((u) => u.startsWith("Price")) && !report.filled.some((f) => f.includes("rate:")), "1m a $0.00 price is ignored");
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
  ok(asked(report, "BNT AND HALF MOON")?.fixed === "NECK TAPE", "2i …it is asked for instead");
  ok(draft.weights.every((x) => Number(x.weight_g) > 0), "2j not one 0 g weight from the 0.00 cells");
  ok(report.filled.filter((f) => f.includes("estimated from the size chart")).length === 2, "2k every filled weight says it is an estimate (2 parts)");
  ok(report.info.some((i) => i.includes("XS") && i.includes("3XL")), "2l XS, XXL, 3XL are off this style, and said");

  // Trims: one answer or none.
  ok(draft.trims.some((t) => t.item_id === trims.find((x) => x.name === "LABEL / WASHCARE LABEL")!.id), "2m CARE LABEL → LABEL / WASHCARE LABEL");
  ok(asked(report, "MAIN LABEL")?.near.length === 3, "2n MAIN LABEL fits three label items — listed, not guessed");
  ok(report.asks.some((q) => q.kind === "process" && q.label.startsWith("ARTWORK")), "2o artwork with no technique is not turned into a process");

  // Checks first.
  ok(report.warnings.some((x) => x.includes("this costing's style is FR10000587")), "2p the wrong style is caught");
  ok(report.warnings.some((x) => x.includes("CLCC227")), "2q the document contradicting itself is said");
  ok(report.warnings.some((x) => x.includes("RIB 1X1 GSM")), "2r the reader's unsure fields are said");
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
  ok(!draft.weights.some((x) => x.component_ids.includes(id("NECK TAPE"))) && asked(report, "BNT")?.fixed === "NECK TAPE", "3g BNT is its own part — NECK TAPE, asked for, not given the body's weight");
  ok(report.info.some((i) => i.includes("11/12") && i.includes("13/14")), "3h sizes beyond the style are said");
  ok(draft.trims.some((t) => t.item_id === trims.find((x) => x.name === "LABEL / COPYRIGHT LABEL")!.id), "3i PIXAR COPYRIGHT LABEL → LABEL / COPYRIGHT LABEL (the brand word is not ours)");
  ok(asked(report, "HEAT TRANSFER MAIN LABEL")?.near[0] === trims.find((x) => x.name === "LABEL / MAIN & SIZE")!.id, "3j a heat-transfer main label is offered its closest items, not matched");
  ok(asked(report, "THREAD")?.near.length === 4, "3k THREAD fits four thread items — listed");
  ok(!report.warnings.some((x) => x.includes("CLCC")) && report.warnings.some((x) => x.includes("this costing's style is FR10000587")), "3l only this pack's own checks are raised");
}

// ---------------------------------------------------------------- §4 asking, and the answers
{
  const components = [{ id: "c-body", name: "ALL BODY" }, { id: "c-tape", name: "NECK TAPE" }];
  const trims = [{ id: "t-main", name: "MAIN LABEL" }];
  const fabrics = [{ id: "fab-sj", name: "SINGLE JERSEY" }, { id: "fab-rib", name: "1X1 RIB" }];
  const ctx = { components, trims, fabrics, garmentProcesses, styleSizes: ["S", "M", "L"] };
  const jersey = "100% BCI Single Jersey 200 gsm";
  const tp = pack({
    components: [
      { name: "Main body", role: "body", fabric: jersey, gsm: 200, grams: null, grams_by_size: [{ size: "S", grams: 100 }, { size: "M", grams: 120 }, { size: "L", grams: 140 }] },
      { name: "BNT", role: "neck_tape", fabric: jersey, gsm: 200, grams: null, grams_by_size: [] },
    ],
    trims: [{ name: "Main label", qty_per_garment: null, unit: null }],
    processes: [{ name: "ARTWORK (technique not stated)", kind: "embellishment" }],
  });
  const { draft, report } = applyTechPack(base([]), tp, ctx);
  const fab = asked(report, jersey);
  ok(report.asks.length === 4, `4a one fabric (for both its parts), the tape's grams, the label's price, the artwork (got ${report.asks.map((q) => q.label).join(", ")})`);
  ok(fab?.near[0] === "fab-sj", "4b the nearest fabric master is offered");
  ok(!isAnswered(asked(report, "BNT")!, { id: null, value: "" }), "4c a part with no grams is not answered");

  const key = (label: string) => asked(report, label)!.key;
  const actx = { fabrics, components, trims, garmentProcesses, pickFabric: (_: unknown, v: { id: string; name: string }) => ({ fabric_id: v.id, quality: v.name }) };
  const res = fillAnswers(draft, report.asks, { [key(jersey)]: { id: "fab-sj", value: "520" }, [key("BNT")]: { id: null, value: "4" }, [key("Main label")]: { id: null, value: "0.8" }, [key("ARTWORK (technique not stated)")]: { id: "p-emb", value: "9" } }, actx);
  const f = res.draft.fabrics[0];
  ok(res.asks.length === 0 && f.fabric_id === "fab-sj" && f.direct_rate === "520", "4d the fabric is added once, at its price");
  ok(res.draft.weights.filter((w) => w.weight_g).every((w) => w.fabric_key === f.key), "4e every part, the one just answered too, is cut from it");
  ok(res.draft.weights.filter((w) => w.component_ids.includes("c-tape") && w.weight_g === "4").length === 3, "4f one typed weight fills each size");
  ok(res.draft.trims.filter((t) => t.item_id === "t-main").length === 1 && res.draft.trims[0].rate === "0.8", "4g the label's price lands on its line");
  ok(res.draft.pieces[0].lines.some((l) => l.process_id === "p-emb" && l.rate === "9"), "4h the artwork becomes the process picked");
  const half = fillAnswers(draft, report.asks, { [key(jersey)]: { id: "fab-sj", value: "" } }, actx);
  ok(half.asks.some((q) => q.kind === "fabric" && q.fixed === "SINGLE JERSEY"), "4i a fabric picked with no price is still asked its price");
  ok(half.draft.fabrics.length === 1 && half.asks.find((q) => q.label === "BNT")?.rowKey === half.draft.fabrics[0].key, "4j a part answered later knows its fabric");

  // An empty trims master (2026-12-03): the price alone puts the label on, by its own name.
  const none = { ...ctx, trims: [] };
  const bare = applyTechPack(base(), tp, none);
  const label = asked(bare.report, "Main label")!;
  ok(isAnswered(label, { id: null, value: "0.5" }), "4m a trim with no master needs only its price");
  const put = fillAnswers(bare.draft, [label], { [label.key]: { id: null, value: "0.5" } }, { ...actx, trims: [] });
  ok(put.draft.trims.some((t) => !t.item_id && t.description === "MAIN LABEL" && t.rate === "0.5"), "4n …and is on the sheet as MAIN LABEL");
  ok(!asked(applyTechPack(put.draft, tp, none).report, "Main label"), "4o reading again does not ask for it twice");

  // The sheet's blank opening line is used, not left empty above the read ones.
  const opening = base();
  opening.weights = [{ key: "w0", piece_key: "pc1", fabric_key: "f1", component_ids: [], size_name: null, weight_g: "", length_cm: "", width_cm: "", gsm: "", wastage_pct: "" }];
  ok(applyTechPack(opening, tp, ctx).draft.weights.every((w) => w.weight_g), "4p no empty component line is left behind");

  // Upload and save (2026-12-03): the price comes from an earlier costing, or is asked.
  const unpriced = base();
  unpriced.fabrics = unpriced.fabrics.map((f) => ({ ...f, direct_rate: "" }));
  const prices = [{ name: "PIQUE 190 GSM", perKg: 445 }, { name: "SINGLE JERSEY 30S COMBED 140 GSM", perKg: 420 }];
  ok(applyTechPack(unpriced, tp, { ...ctx, fabricPrices: prices }).draft.fabrics[0].direct_rate === "420", "4q an unpriced fabric takes its last price");
  ok(applyTechPack(unpriced, tp, ctx).report.asks[0].kind === "fabric", "4r with no earlier price it is asked, first");
  ok(applyTechPack(base(), tp, { ...ctx, fabricPrices: prices }).draft.fabrics[0].direct_rate === "529", "4s a typed price is never replaced");

  // A weight typed for every size is not weighed again per size.
  const typed = base();
  typed.weights = [{ key: "w1", piece_key: "pc1", fabric_key: "f1", component_ids: ["c-body"], size_name: null, weight_g: "150", length_cm: "", width_cm: "", gsm: "", wastage_pct: "" }];
  const again = applyTechPack(typed, tp, ctx);
  ok(again.draft.weights.filter((w) => w.component_ids.includes("c-body")).length === 1, "4k an every-size weight is kept, not doubled by size lines");

  // A Direct sheet has one grams column.
  const direct = base();
  direct.header = { ...direct.header, costing_mode: "direct" };
  const one = applyTechPack(direct, tp, ctx).draft.weights.filter((w) => w.component_ids.includes("c-body"));
  ok(one.length === 1 && one[0].size_name === null && one[0].weight_g === "120", "4l Direct takes the middle size alone");
}

if (failed) {
  console.error(`check:costing-read — ${failed} failed`);
  process.exit(1);
}
console.log("check:costing-read — all passed");
