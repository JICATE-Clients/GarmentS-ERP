import { fabricPricePerKg } from "@/lib/sales/sample-costing/calc";
import { newPieceLine, newTrim, newWeightRows } from "@/lib/sales/sample-costing/revision-draft";
import type { CostingDraft, PieceLineDraft, WeightDraft } from "@/lib/sales/sample-costing/types";
import { estimateFromChart } from "./estimate";
import type { TechPack, TechPackAsk, TechPackReport, WeightEntry } from "./types";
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
 *    master fits (`vocab.ts`: name, words with trade synonyms, then the part's role).
 *  - ASK FOR THE REST (2026-12-03). What fits no master, and a figure the tech pack does
 *    not print, is a question in the panel (`TechPackAsk`), answered by `answers.ts`.
 *  - SAY WHAT IS ESTIMATED. A weight worked out from the size chart (`estimate.ts`) says so.
 *  - CHECK BEFORE TRUSTING. The wrong file, the document contradicting itself and the
 *    reader's unsure fields come first, as warnings.
 *  - NOTHING IS SAVED HERE. The result is the draft on screen; Save is the person's.
 */

type Opt = { id: string; name: string };
export type ProcessOpt = Opt & { garment_kind: "cmt" | "embellishment"; standard_rate: number | null };

export type ApplyContext = {
  components: readonly Opt[];
  trims: readonly Opt[];
  /** The fabric master, to offer the nearest for a fabric the sheet does not hold yet. */
  fabrics?: readonly Opt[];
  garmentProcesses: readonly ProcessOpt[];
  /** What earlier approved costings paid per kg, newest first. A tech pack never prices its fabric. */
  fabricPrices?: readonly { name: string; perKg: number }[];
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
const ask = (kind: TechPackAsk["kind"], n: number, label: string, over: Partial<TechPackAsk>): TechPackAsk => ({
  key: `${kind}-${n}`, kind, label, fixed: null, near: [], rowKey: null, fabric: null, componentIds: [], grams: [], gsm: null, processKind: null, ...over,
});
/** The masters that nearly fit, best first: those matching on words, else the closest. */
const nearIds = (m: { hit: unknown; candidates?: readonly Opt[] }, printed: string, opts: readonly Opt[]) =>
  (m.candidates?.length ? m.candidates : closest(printed, opts)).map((x) => x.id);

/** "components.1.gsm" → "RIB 1X1 GSM". A process is a question of its own, so never listed. */
function unsureField(tp: TechPack, path: string): string | null {
  const [list, i, field] = path.split(/[.[\]]+/).filter(Boolean);
  const row = list === "components" ? tp.components[Number(i)] : list === "trims" ? tp.trims[Number(i)] : null;
  // The role is our own sorting of the part, nothing the merchandiser can check.
  if (!row || field === "role") return null;
  return `${row.name}${field && field !== "name" ? ` ${field === "gsm" ? "GSM" : field.replace(/_/g, " ")}` : ""}`;
}

/**
 * A part's weight, written into the draft's weight lines — by the read, and by an answer.
 * Returns the typed weight it left alone, or null. A weight typed for EVERY size counts as
 * typed for each: adding a size's own line beside it would weigh the part twice.
 */
export function writeWeight(
  weights: WeightDraft[],
  pieceKey: string,
  componentId: string,
  fabricKey: string | null,
  gsm: number | null,
  entries: readonly WeightEntry[],
): { weights: WeightDraft[]; written: WeightEntry[]; kept: string | null } {
  const held = weights.filter((w) => w.component_ids.includes(componentId) && !blank(w.weight_g));
  let out = weights;
  let kept: string | null = null;
  const written: WeightEntry[] = [];
  for (const e of entries) {
    const typed = held.find((w) => w.size_name === e.size || w.size_name == null || e.size == null);
    if (typed) {
      kept = typed.weight_g;
      continue;
    }
    const row =
      out.find((w) => w.component_ids.includes(componentId) && w.size_name === e.size) ??
      out.find((w) => w.component_ids.length === 0 && blank(w.weight_g) && w.size_name === e.size && (fabricKey == null || w.fabric_key === fabricKey)) ??
      // The sheet's own blank opening line takes the first size, so it is not left empty above.
      out.find((w) => w.component_ids.length === 0 && blank(w.weight_g) && w.size_name == null && (fabricKey == null || !w.fabric_key || w.fabric_key === fabricKey));
    const base = row ? { ...row, size_name: e.size } : newWeightRows(pieceKey, [componentId], fabricKey, [e.size])[0];
    const next: WeightDraft = {
      ...base,
      component_ids: base.component_ids.length ? base.component_ids : [componentId],
      fabric_key: base.fabric_key ?? fabricKey,
      weight_g: fmtG(e.grams),
      gsm: blank(base.gsm) && gsm ? String(gsm) : base.gsm,
    };
    out = row ? out.map((w) => (w === row ? next : w)) : [...out, next];
    written.push(e);
  }
  return { weights: out, written, kept };
}

export function applyTechPack(draft: CostingDraft, tp: TechPack, ctx: ApplyContext): { draft: CostingDraft; report: TechPackReport } {
  const report: TechPackReport = { warnings: [], filled: [], kept: [], asks: [], info: [] };
  const pieceKey = draft.pieces[0]?.key ?? "";
  let weights: WeightDraft[] = draft.weights.map((w) => ({ ...w }));
  const trims = draft.trims.map((t) => ({ ...t }));
  const pieces = draft.pieces.map((p) => ({ ...p, lines: p.lines.map((l) => ({ ...l })) }));
  /** The process lines already on the sheet: theirs to price, so never asked about. */
  const had = new Set(pieces[0]?.lines.map((l) => l.key));

  /* ---- CHECKS FIRST ---- */
  // The wrong file: no word of the costing's style in the tech pack's product, or back.
  if (ctx.style?.name) {
    const prod = [tp.product.number, tp.product.name, tp.style_name, tp.product.description].filter(Boolean).join(" ");
    if (prod.trim()) {
      const theirs = new Set(words(prod));
      const mine = words(`${ctx.style.name} ${ctx.style.description ?? ""}`).filter((w) => w.length >= 3);
      if (!mine.some((w) => theirs.has(w))) {
        report.warnings.push(`This tech pack is for ${tp.product.name ?? tp.style_name ?? tp.product.number} — this costing's style is ${ctx.style.name}. Is it the right file?`);
      }
    }
  }
  report.warnings.push(...(tp.notes ?? "").split(/\n+/).map((l) => l.trim()).filter(Boolean));
  const unsure = [...new Set(tp.uncertain.map((p) => unsureField(tp, p)).filter(Boolean))];
  if (unsure.length) report.warnings.push(`Hard to read, please check: ${unsure.join(", ")}`);

  /* ---- SIZES: the tech pack's run mapped onto the style's own sizes by name ---- */
  // By `sizeMatchKey`: the tech pack's 5/6 is our 5/6YRS, its MEDIUM our M.
  const styleByKey = new Map(ctx.styleSizes.map((s) => [sizeMatchKey(s), s]));
  const sizeOf = (printed: string) => styleByKey.get(sizeMatchKey(printed)) ?? null;
  const offStyle = new Set<string>();

  const liveFabrics = draft.fabrics
    .filter((f) => f.fabric_id || f.quality.trim())
    .map((f) => ({ key: f.key, name: f.quality }));
  const estimates = estimateFromChart(tp);

  /** Fabrics the sheet does not hold yet, by printed name → the components cut from them. */
  const missingFabrics = new Map<string, string[]>();
  /* ONE GRAMS COLUMN ON A DIRECT SHEET (client 2026-11-30): the middle size costs every size. */
  const oneSize = draft.header.costing_mode === "direct";

  tp.components.forEach((c, i) => {
    const m = matchComponent(c.name, c.role, ctx.components);
    const fabricKey = matchFabric(c.fabric, liveFabrics)?.key ?? null;
    if (!fabricKey && c.fabric?.trim()) missingFabrics.set(c.fabric, [...(missingFabrics.get(c.fabric) ?? []), ...(m.hit ? [m.hit.id] : [])]);

    // Printed grams first; else the size-chart estimate; else it is asked for.
    const printed = c.grams_by_size.filter((x) => x.grams > 0);
    const est = estimates.get(i) ?? [];
    const estimated = !printed.length && !(c.grams != null && c.grams > 0) && est.length > 0;
    const source = printed.length ? printed : estimated ? est : [];
    const mapped = source.filter((x) => sizeOf(x.size));
    for (const x of source) if (!sizeOf(x.size)) offStyle.add(x.size);
    let entries: WeightEntry[] = mapped.length
      ? mapped.map((x) => ({ size: sizeOf(x.size), grams: x.grams }))
      : c.grams != null && c.grams > 0
        ? [{ size: null, grams: c.grams }]
        : source.length
          ? [{ size: null, grams: source.reduce((t, x) => t + x.grams, 0) / source.length }]
          : [];
    if (oneSize && entries.length) entries = [{ size: null, grams: entries[Math.floor((entries.length - 1) / 2)].grams }];

    if (!m.hit || !entries.length) {
      const typed = m.hit && weights.find((w) => w.component_ids.includes(m.hit.id) && !blank(w.weight_g));
      if (m.hit && typed) report.kept.push(`${m.hit.name} (${typed.weight_g} g)`);
      else
        report.asks.push(
          ask("part", i, c.name, {
            fixed: m.hit?.name ?? null,
            componentIds: m.hit ? [m.hit.id] : [],
            near: m.hit ? [] : nearIds(m, c.name, ctx.components),
            rowKey: fabricKey,
            fabric: c.fabric,
            grams: entries,
            gsm: c.gsm,
          }),
        );
      return;
    }
    const res = writeWeight(weights, pieceKey, m.hit.id, fabricKey, c.gsm, entries);
    weights = res.weights;
    if (res.kept) report.kept.push(`${m.hit.name} (${res.kept} g)`);
    if (res.written.length) {
      const list = res.written.map((e) => `${e.size ? `${e.size} ` : ""}${fmtG(e.grams)}`).join(" · ");
      report.filled.push(`${m.hit.name}: ${list} g${estimated ? " (estimated from the size chart)" : ""}`);
    }
  });

  /* FABRICS: one not on the sheet is picked once for every part cut from it; one that is,
     but has no price yet, is asked its ₹ / kg. */
  let n = 0;
  for (const [printed, componentIds] of missingFabrics)
    report.asks.push(ask("fabric", n++, printed, { fabric: printed, componentIds, near: closest(printed, ctx.fabrics ?? []).map((x) => x.id) }));
  /* SAVE NEEDS EVERY FABRIC PRICED (user 2026-12-03: "just upload the tech pack and save"),
     so an unpriced one takes its latest price from an earlier costing, and says so. */
  const fabrics = draft.fabrics.map((f) => {
    if (blank(f.quality) || fabricPricePerKg(f) != null) return f;
    const mine = words(f.quality);
    const past = ctx.fabricPrices?.find((p) => {
      const theirs = new Set(words(p.name));
      return mine.every((w) => theirs.has(w));
    });
    if (!past) {
      report.asks.push(ask("fabric", n++, "Fabric price", { fixed: f.quality, rowKey: f.key }));
      return f;
    }
    report.filled.push(`${f.quality}: ₹ ${past.perKg} / kg (from an earlier costing)`);
    return { ...f, is_direct: true, direct_rate: String(past.perKg) };
  });
  // A line naming a fabric but no component or weight blocks Save: the opening blanks go once read.
  if (weights.some((w) => !blank(w.weight_g)))
    weights = weights.filter((w) => w.component_ids.length || [w.weight_g, w.length_cm, w.width_cm, w.gsm].some((v) => !blank(v)));
  if (offStyle.size) report.info.push(`Sizes on the tech pack but not on this style, left out: ${[...offStyle].join(", ")}`);

  tp.trims.forEach((t, i) => {
    const m = matchByWords(t.name, ctx.trims);
    const qty = t.qty_per_garment != null && t.qty_per_garment > 0 ? String(t.qty_per_garment) : "";
    if (!m.hit) {
      // Already on the sheet by name alone (a costing line needs no master item), and priced.
      const named = trims.filter((x) => !x.item_id && !blank(x.description)).map((x) => ({ id: x.key, name: x.description, line: x }));
      const own = matchByWords(t.name, named).hit;
      if (own && (!blank(own.line.rate) || !blank(own.line.pack_price))) {
        report.kept.push(own.name);
        return;
      }
      report.asks.push(ask("trim", i, t.name, { near: nearIds(m, t.name, ctx.trims) }));
      return;
    }
    const item = m.hit;
    const held = trims.find((x) => x.item_id === item.id);
    if (held) {
      if (!blank(held.qty) || !qty) {
        report.kept.push(item.name);
        return;
      }
      held.qty = qty;
      // A consumption only counts on a pack-priced line; a direct line is a flat ₹ per piece.
      if (blank(held.rate)) held.is_direct = false;
      report.filled.push(`${item.name}: ${qty}${t.unit ? ` ${t.unit}` : ""} per garment`);
      return;
    }
    const free = trims.find((x) => !x.item_id && blank(x.description) && blank(x.qty) && blank(x.rate));
    const row = free ?? newTrim(pieceKey, item.id, item.name);
    row.item_id = item.id;
    row.description = row.description || item.name;
    row.qty = qty;
    row.is_direct = !qty;
    if (!free) trims.push(row);
    report.filled.push(`${item.name}${qty ? `: ${qty}${t.unit ? ` ${t.unit}` : ""} per garment` : ""}`);
    if (blank(row.rate) && blank(row.pack_price)) report.asks.push(ask("trim", i, t.name, { fixed: item.name, rowKey: row.key }));
  });

  const piece = pieces[0];
  tp.processes.forEach((p, i) => {
    const pool = ctx.garmentProcesses.filter((x) => x.garment_kind === p.kind);
    const opts = pool.length ? pool : ctx.garmentProcesses;
    const m = matchByWords(p.name, opts);
    if (!piece) return;
    if (!m.hit) {
      report.asks.push(ask("process", i, p.name, { near: nearIds(m, p.name, opts), processKind: p.kind }));
      return;
    }
    const proc = m.hit;
    if (piece.lines.some((l) => l.process_id === proc.id)) {
      report.kept.push(proc.name);
      return;
    }
    const line = addProcess(piece.lines, proc);
    report.filled.push(`${proc.name}${line.rate ? ` at ₹ ${line.rate}` : ""}`);
  });

  /* PRINTED PRICES: placed only on a process line of that name whose rate is still
     blank. A zero is not a price. Anything else is said, not guessed at. */
  for (const r of tp.rates) {
    if (!(r.rate > 0)) continue;
    const target = matchByWords(r.what, ctx.garmentProcesses).hit;
    const line = target ? piece?.lines.find((l) => l.process_id === target.id && blank(l.rate)) : undefined;
    if (line) {
      line.rate = String(r.rate);
      report.filled.push(`${line.process_name} rate: ₹ ${r.rate}`);
    } else {
      report.info.push(`Price on the tech pack, not used: ${r.what} ${r.rate}${r.unit ? ` / ${r.unit}` : ""}`);
    }
  }
  // Asked last: a price printed on the document may have filled the line's rate.
  piece?.lines.forEach((l, i) => {
    if (l.process_id && blank(l.rate) && !had.has(l.key)) report.asks.push(ask("process", 1000 + i, l.process_name, { fixed: l.process_name, rowKey: l.key }));
  });

  if (tp.construction.length) report.info.push(`Construction: ${tp.construction.join(" · ")}`);

  // The fabric is most of the cost, so it is asked first.
  report.asks.sort((a, b) => Number(b.kind === "fabric") - Number(a.kind === "fabric"));
  return { draft: { ...draft, fabrics, weights, trims, pieces }, report };
}

/** A process line added (into a blank line of its kind when there is one), at its standard rate. */
export function addProcess(lines: PieceLineDraft[], proc: ProcessOpt): PieceLineDraft {
  const line = newPieceLine(proc.garment_kind, proc.id, proc.name);
  if (proc.standard_rate != null && proc.standard_rate > 0) line.rate = String(proc.standard_rate);
  const free = lines.findIndex((l) => l.kind === proc.garment_kind && !l.process_id && blank(l.process_name) && blank(l.rate));
  if (free >= 0) lines[free] = line;
  else lines.push(line);
  return line;
}
