import { sizesOf } from "@/lib/sales/sample-costing/calc";
import { newFabric, newTrim } from "@/lib/sales/sample-costing/revision-draft";
import type { CostingDraft, FabricDraft } from "@/lib/sales/sample-costing/types";
import { addProcess, writeWeight, type ProcessOpt } from "./apply";
import type { AskAnswer, TechPackAsk } from "./types";

/**
 * THE ANSWERS TO WHAT THE TECH PACK LEFT OPEN, WRITTEN INTO THE DRAFT (user 2026-12-03).
 * Pure, as `applyTechPack` is. A question not answered yet stays in `asks`; one answered by
 * half (a fabric picked, its price not typed) comes back asking only the other half.
 */

type Opt = { id: string; name: string };
export type AnswerContext = {
  fabrics: readonly Opt[];
  components: readonly Opt[];
  trims: readonly Opt[];
  garmentProcesses: readonly ProcessOpt[];
  /** What picking a fabric writes on its line — the screen's own rule (remembered rates). */
  pickFabric: (f: FabricDraft, v: Opt) => Partial<FabricDraft>;
};

const figure = (a?: AskAnswer) => (Number(a?.value) > 0 ? String(Number(a?.value)) : "");

/** Enough said to write it: the master, plus the figure where nothing can be written without one. */
export function isAnswered(q: TechPackAsk, a?: AskAnswer): boolean {
  if (!a) return false;
  // A trim needs no master: priced alone, it goes on the sheet by the tech pack's name.
  if (q.kind === "trim" && figure(a)) return true;
  if (q.fixed && !(q.kind === "part" && q.grams.length)) return !!figure(a);
  return (!!q.fixed || !!a.id) && (q.kind !== "part" || q.grams.length > 0 || !!figure(a));
}

export function fillAnswers(
  draft: CostingDraft,
  asks: readonly TechPackAsk[],
  answers: Readonly<Record<string, AskAnswer>>,
  ctx: AnswerContext,
): { draft: CostingDraft; asks: TechPackAsk[]; filled: string[] } {
  const pieceKey = draft.pieces[0]?.key ?? "";
  let { fabrics, weights, trims } = draft;
  const pieces = draft.pieces.map((p) => ({ ...p, lines: p.lines.map((l) => ({ ...l })) }));
  const filled: string[] = [];
  const left: TechPackAsk[] = [];
  /** A printed fabric → the line just picked for it, for the parts answered below. */
  const picked = new Map<string, string>();

  // Fabrics first: a part answered in the same go is cut from the fabric picked here.
  for (const q of [...asks].sort((a, b) => Number(b.kind === "fabric") - Number(a.kind === "fabric"))) {
    const a = answers[q.key];
    const value = figure(a);
    if (!isAnswered(q, a)) {
      const key = q.kind === "part" && q.fabric ? picked.get(q.fabric) : undefined;
      left.push(key ? { ...q, rowKey: q.rowKey ?? key } : q);
      continue;
    }
    if (q.kind === "fabric") {
      if (q.rowKey) {
        fabrics = fabrics.map((f) => (f.key === q.rowKey ? { ...f, is_direct: true, direct_rate: value } : f));
        filled.push(`${q.fixed}: ₹ ${value} / kg`);
        continue;
      }
      const v = ctx.fabrics.find((x) => x.id === a.id)!;
      let row = fabrics.find((f) => f.fabric_id === v.id);
      if (!row) {
        const free = fabrics.find((f) => !f.fabric_id && !f.quality.trim());
        const base = free ?? newFabric();
        row = { ...base, ...ctx.pickFabric(base, v) };
        const added = row;
        fabrics = free ? fabrics.map((f) => (f === free ? added : f)) : [...fabrics, added];
      }
      if (value) {
        const priced = { ...row, is_direct: true, direct_rate: value };
        fabrics = fabrics.map((f) => (f.key === priced.key ? priced : f));
        row = priced;
      }
      const key = row.key;
      if (q.fabric) picked.set(q.fabric, key);
      weights = weights.map((w) => (!w.fabric_key && w.component_ids.some((id) => q.componentIds.includes(id)) ? { ...w, fabric_key: key } : w));
      filled.push(`${v.name}${value ? `: ₹ ${value} / kg` : ""}`);
      if (row.is_direct && !row.direct_rate.trim()) left.push({ ...q, label: "Fabric price", fixed: v.name, rowKey: key });
    } else if (q.kind === "part") {
      const id = q.componentIds[0] ?? a.id!;
      const entries = value ? sizesOf(weights).map((size) => ({ size, grams: Number(value) })) : q.grams;
      const fabricKey = q.rowKey ?? (q.fabric ? (picked.get(q.fabric) ?? null) : null);
      const res = writeWeight(weights, pieceKey, id, fabricKey, q.gsm, entries);
      weights = res.weights;
      const name = q.fixed ?? ctx.components.find((c) => c.id === id)?.name ?? q.label;
      filled.push(res.written.length ? `${name}: ${value ? `${value} g` : "weight from the size chart"}` : `${name}: already had ${res.kept} g`);
    } else if (q.kind === "trim") {
      const price = value ? { rate: value, is_direct: true } : {};
      if (q.rowKey) trims = trims.map((t) => (t.key === q.rowKey ? { ...t, ...price } : t));
      else {
        const item = ctx.trims.find((t) => t.id === a?.id) ?? { id: null, name: q.label.trim().toUpperCase() };
        const held = trims.find((t) => (item.id ? t.item_id === item.id : !t.item_id && t.description.trim().toUpperCase() === item.name));
        const free = held ?? trims.find((t) => !t.item_id && !t.description.trim() && !t.qty.trim() && !t.rate.trim());
        const row = { ...(free ?? newTrim(pieceKey)), item_id: item.id, description: free?.description || item.name, ...price };
        trims = free ? trims.map((t) => (t === free ? row : t)) : [...trims, row];
      }
      filled.push(`${q.fixed ?? ctx.trims.find((t) => t.id === a?.id)?.name ?? q.label}${value ? `: ₹ ${value}` : ""}`);
    } else {
      const lines = pieces[0]?.lines ?? [];
      const proc = ctx.garmentProcesses.find((x) => x.id === a.id);
      const line = q.rowKey ? lines.find((l) => l.key === q.rowKey) : proc ? (lines.find((l) => l.process_id === proc.id) ?? addProcess(lines, proc)) : undefined;
      if (line && value) line.rate = value;
      filled.push(`${line?.process_name ?? q.label}${line?.rate ? `: ₹ ${line.rate}` : ""}`);
    }
  }
  return { draft: { ...draft, fabrics, weights, trims, pieces }, asks: left, filled };
}
