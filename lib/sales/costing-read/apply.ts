import { newPieceLine, newTrim, newWeightRows } from "@/lib/sales/sample-costing/revision-draft";
import type { CostingDraft, WeightDraft } from "@/lib/sales/sample-costing/types";
import { estimateFromChart } from "./estimate";
import type { TechPack, TechPackReport } from "./types";
import { closest, matchByWords, matchComponent, matchFabric, sizeMatchKey, words } from "./vocab";

/**
 * A READ TECH PACK, WRITTEN INTO THE UNSAVED DRAFT (plan Part A). Pure — the browser
 * runs it on its own state and `scripts/check-costing-read.mts` runs it on vectors,
 * including the real tech pack it was shaped by (1000143743 CLCC327, 2026-11-27).
 *
 * THE RULES, each one a sentence in the panel the operator reads after a read:
 *  - FILL BLANKS ONLY. A cell somebody typed is left exactly as it is and listed
 *    under "kept yours" — the reader suggests, the merchandiser decides.
 *  - MATCH, NEVER INVENT. A component, trim or process becomes a line only when ONE
 *    master fits (`vocab.ts`: name, words with trade synonyms, then the part's role);
 *    several fitting are listed as candidates, none fitting as "not matched".
 *  - SAY WHAT IS ESTIMATED. A weight worked out from the size chart (`estimate.ts`)
 *    says so, with its working.
 *  - CHECK BEFORE TRUSTING. The wrong file, the document contradicting itself and the
 *    reader's unsure fields come first, as warnings.
 *  - NOTHING IS SAVED HERE. The result is the draft on screen; Save is the person's.
 */

type Opt = { id: string; name: string };
type ProcessOpt = Opt & { garment_kind: "cmt" | "embellishment"; standard_rate: number | null };

export type ApplyContext = {
  components: readonly Opt[];
  trims: readonly Opt[];
  garmentProcesses: readonly ProcessOpt[];
  /** The style's size run from Sample Entry, in order. */
  styleSizes: readonly string[];
  /** The costing's style, to check the tech pack is for it. */
  style?: { name: string; description?: string | null } | null;
};

/** One master by name: exact (normalised), else the ONE option one name contains. Kept for callers. */
export function matchOne<T extends Opt>(name: string | null | undefined, opts: readonly T[]): T | null {
  return matchByWords(name, opts).hit;
}

const fmtG = (g: number) => String(Math.round(g * 100) / 100);
const blank = (v: string | null | undefined) => !(v ?? "").trim();
const listOf = (xs: readonly Opt[]) => xs.slice(0, 4).map((x) => x.name).join("; ") + (xs.length > 4 ? ` +${xs.length - 4}` : "");

export function applyTechPack(draft: CostingDraft, tp: TechPack, ctx: ApplyContext): { draft: CostingDraft; report: TechPackReport } {
  const report: TechPackReport = { warnings: [], filled: [], kept: [], unmatched: [], info: [] };
  const pieceKey = draft.pieces[0]?.key ?? "";
  let weights: WeightDraft[] = draft.weights.map((w) => ({ ...w }));
  const trims = draft.trims.map((t) => ({ ...t }));
  const pieces = draft.pieces.map((p) => ({ ...p, lines: p.lines.map((l) => ({ ...l })) }));

  /* ---- CHECKS FIRST ---- */
  // The wrong file: no word of the costing's style in the tech pack's product, or back.
  if (ctx.style?.name) {
    const prod = [tp.product.number, tp.product.name, tp.style_name, tp.product.description].filter(Boolean).join(" ");
    if (prod.trim()) {
      const theirs = new Set(words(prod));
      const mine = words(`${ctx.style.name} ${ctx.style.description ?? ""}`).filter((w) => w.length >= 3);
      if (!mine.some((w) => theirs.has(w))) {
        report.warnings.push(`This tech pack is for ${tp.product.number ?? ""} ${tp.product.name ?? tp.style_name ?? ""}`.trim() + ` — this costing's style is ${ctx.style.name}. Check it is the right file before saving.`);
      }
    }
  }
  if (tp.notes?.trim()) report.warnings.push(tp.notes.trim());
  if (tp.uncertain.length) report.warnings.push(`The reader was unsure of: ${tp.uncertain.join(", ")} — check those values.`);

  /* ---- SIZES: the tech pack's run mapped onto the style's own sizes by name ---- */
  // By `sizeMatchKey`: the tech pack's 5/6 is our 5/6YRS, its MEDIUM our M.
  const styleByKey = new Map(ctx.styleSizes.map((s) => [sizeMatchKey(s), s]));
  const sizeOf = (printed: string) => styleByKey.get(sizeMatchKey(printed)) ?? null;
  const offStyle = new Set<string>();

  const liveFabrics = draft.fabrics
    .filter((f) => f.fabric_id || f.quality.trim())
    .map((f) => ({ key: f.key, name: f.quality }));
  const estimates = estimateFromChart(tp);

  tp.components.forEach((c, i) => {
    const m = matchComponent(c.name, c.role, ctx.components);
    if (!m.hit) {
      report.unmatched.push(
        "candidates" in m && m.candidates.length > 1
          ? `Component "${c.name}": ${m.candidates.length} masters fit (${listOf(m.candidates)}) — pick one`
          : `Component "${c.name}" (${c.role.replace("_", " ")})`,
      );
      return;
    }
    const comp = m.hit;
    const label = m.how === "role" ? `${comp.name} (tech pack: ${c.name})` : comp.name;
    const fabricKey = matchFabric(c.fabric, liveFabrics)?.key ?? null;

    // Printed grams first; else the size-chart estimate; else nothing to fill.
    const printed = c.grams_by_size.filter((x) => x.grams > 0).map((x) => ({ size: x.size, grams: x.grams, working: "" }));
    const est = estimates.get(i) ?? [];
    const estimated = !printed.length && !(c.grams != null && c.grams > 0) && est.length > 0;
    const source = printed.length ? printed : estimated ? est : [];
    const mapped = source.filter((x) => sizeOf(x.size));
    for (const x of source) if (!sizeOf(x.size)) offStyle.add(x.size);
    const entries: { size: string | null; grams: number; working: string }[] = mapped.length
      ? mapped.map((x) => ({ size: sizeOf(x.size), grams: x.grams, working: x.working }))
      : c.grams != null && c.grams > 0
        ? [{ size: null, grams: c.grams, working: "" }]
        : source.length
          ? [{ size: null, grams: source.reduce((t, x) => t + x.grams, 0) / source.length, working: "average of the sizes" }]
          : [];
    if (!entries.length) {
      report.unmatched.push(
        `${label}: no weight on the tech pack${c.gsm ? "" : " and no GSM"}${["body", "sleeve", "neck_rib", "collar", "front", "back"].includes(c.role) ? "" : " — type it (too small to size from the chart)"}`,
      );
      return;
    }
    for (const e of entries) {
      const where = `${label}${e.size ? ` · ${e.size}` : ""}`;
      const own = weights.find((w) => w.component_ids.includes(comp.id) && w.size_name === e.size);
      const seeded = own
        ? null
        : weights.find((w) => w.component_ids.length === 0 && blank(w.weight_g) && w.size_name === e.size && (fabricKey == null || w.fabric_key === fabricKey));
      const row = own ?? seeded;
      if (row && !blank(row.weight_g)) {
        report.kept.push(`Weight · ${where} (${row.weight_g} g)`);
        continue;
      }
      if (row) {
        row.component_ids = row.component_ids.length ? row.component_ids : [comp.id];
        row.fabric_key = row.fabric_key ?? fabricKey;
        row.weight_g = fmtG(e.grams);
        if (blank(row.gsm) && c.gsm) row.gsm = String(c.gsm);
      } else {
        const [fresh] = newWeightRows(pieceKey, [comp.id], fabricKey, [e.size]);
        fresh.weight_g = fmtG(e.grams);
        if (c.gsm) fresh.gsm = String(c.gsm);
        weights = [...weights, fresh];
      }
      report.filled.push(
        `Weight · ${where}: ${fmtG(e.grams)} g${estimated ? ` — ESTIMATED from the size chart (${e.working})` : ""}${fabricKey ? "" : " · pick its fabric"}`,
      );
    }
  });
  if (offStyle.size) report.info.push(`Sizes on the tech pack but not on this style, left out: ${[...offStyle].join(", ")}`);

  for (const t of tp.trims) {
    const m = matchByWords(t.name, ctx.trims);
    if (!m.hit) {
      const near = closest(t.name, ctx.trims);
      report.unmatched.push(
        "candidates" in m && m.candidates.length > 1
          ? `Trim "${t.name}": ${m.candidates.length} items fit (${listOf(m.candidates)}) — pick one`
          : `Trim "${t.name}"${near.length ? ` — closest: ${listOf(near)}` : ""}`,
      );
      continue;
    }
    const item = m.hit;
    const qty = t.qty_per_garment != null && t.qty_per_garment > 0 ? String(t.qty_per_garment) : "";
    const held = trims.find((x) => x.item_id === item.id);
    if (held) {
      if (!blank(held.qty) || !qty) {
        report.kept.push(`Trim · ${item.name}${held.qty ? ` (${held.qty})` : ""}`);
        continue;
      }
      held.qty = qty;
      // A consumption only counts on a pack-priced line; a direct line is a flat ₹ per piece.
      if (blank(held.rate)) held.is_direct = false;
      report.filled.push(`Trim · ${item.name}: ${qty}${t.unit ? ` ${t.unit}` : ""} per garment`);
      continue;
    }
    const free = trims.find((x) => !x.item_id && blank(x.description) && blank(x.qty) && blank(x.rate));
    const row = free ?? newTrim(pieceKey, item.id, item.name);
    row.item_id = item.id;
    row.description = row.description || item.name;
    row.qty = qty;
    row.is_direct = !qty;
    if (!free) trims.push(row);
    report.filled.push(`Trim · ${item.name}${item.name !== t.name ? ` (tech pack: ${t.name})` : ""}${qty ? `: ${qty}${t.unit ? ` ${t.unit}` : ""} per garment` : " — consumption not printed, type it"}`);
  }

  const piece = pieces[0];
  for (const p of tp.processes) {
    const pool = ctx.garmentProcesses.filter((x) => x.garment_kind === p.kind);
    const m = matchByWords(p.name, pool.length ? pool : ctx.garmentProcesses);
    if (!m.hit || !piece) {
      report.unmatched.push(
        "candidates" in m && m.candidates.length > 1 ? `Process "${p.name}": ${m.candidates.length} fit (${listOf(m.candidates)}) — pick one` : `Process "${p.name}"`,
      );
      continue;
    }
    const proc = m.hit;
    if (piece.lines.some((l) => l.process_id === proc.id)) {
      report.kept.push(`Process · ${proc.name}`);
      continue;
    }
    const line = newPieceLine(proc.garment_kind, proc.id, proc.name);
    if (proc.standard_rate != null && proc.standard_rate > 0) line.rate = String(proc.standard_rate);
    const free = piece.lines.findIndex((l) => l.kind === proc.garment_kind && !l.process_id && blank(l.process_name) && blank(l.rate));
    if (free >= 0) piece.lines[free] = { ...line, key: piece.lines[free].key };
    else piece.lines.push(line);
    report.filled.push(`${proc.garment_kind === "cmt" ? "CMT" : "Process"} · ${proc.name}${line.rate ? ` at ₹ ${line.rate}` : ""}`);
  }

  /* PRINTED PRICES: placed only on a process line of that name whose rate is still
     blank. A zero is not a price. Anything else is said, not guessed at. */
  for (const r of tp.rates) {
    if (!(r.rate > 0)) continue;
    const target = matchByWords(r.what, ctx.garmentProcesses).hit;
    const line = target ? piece?.lines.find((l) => l.process_id === target.id && blank(l.rate)) : undefined;
    if (line) {
      line.rate = String(r.rate);
      report.filled.push(`Rate · ${line.process_name}: ₹ ${r.rate}`);
    } else {
      report.unmatched.push(`Price "${r.what}" ${r.rate}${r.unit ? ` / ${r.unit}` : ""} — not placed`);
    }
  }

  if (tp.construction.length) report.info.push(`Construction (for the CMT rate): ${tp.construction.join(" · ")}`);

  return { draft: { ...draft, weights, trims, pieces }, report };
}
