"use server";

import { can } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { loadOrderSampleCostings } from "./order-samples";
import { sampleRateBookOf, type SampleRateIndex } from "./rates";

/**
 * The Order Budget's sample default rates — the index `sampleRateFor` reads
 * (`rates.ts` has the rule). Read only; the screen writes a figure into a BLANK
 * rate box and the budget's own save stores it.
 *
 * `refs` are the items and processes on the budget's lines: the facts the rule
 * needs about them (a fabric's structure, an item's base unit, whether a
 * process knits or dyes) are read here in the same pass rather than shipped
 * for every material in the masters.
 *
 * A FAILED READ IS `ok: false`, never an empty index that would read as "the
 * sample priced nothing". The budget screen logs it and carries on without
 * defaults — a convenience must not stop a budget from opening.
 */
export async function loadSampleRates(
  garmentOrderIds: readonly string[],
  refs: { itemIds: readonly string[]; processIds: readonly string[] },
): Promise<{ ok: true; index: SampleRateIndex } | { ok: false; error: string }> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  const res = await loadOrderSampleCostings(garmentOrderIds);
  if (!res.ok) return res;
  const { links, records, labels } = res.data;
  const index: SampleRateIndex = { books: {}, kgUomIds: [], items: {}, processes: {}, consumption: {} };
  if (links.length === 0) return { ok: true, index };

  for (const l of links) {
    const rec = records[l.cost_sheet_id];
    if (!rec) continue;
    (index.books[l.garment_order_id] ??= []).push({
      style_ref_no: l.style_ref_no,
      book: sampleRateBookOf(rec.draft, labels[l.cost_sheet_id] ?? "Approved sample"),
    });
  }

  const itemIds = [...new Set(refs.itemIds.filter(Boolean))];
  const processIds = [...new Set(refs.processIds.filter(Boolean))];
  const s = await createClient();
  const [uomRes, itemRes, procRes, bomRes] = await Promise.all([
    s.from("uoms").select("id, code, name"),
    itemIds.length
      ? s.from("items").select("id, category_id, base_uom_id").in("id", itemIds)
      : Promise.resolve({ data: [], error: null }),
    processIds.length
      ? s.from("processes").select("id, is_knitting, is_dyeing").in("id", processIds)
      : Promise.resolve({ data: [], error: null }),
    /* THE ORDER'S OWN CONSUMPTION — what a Direct-rate trim's ₹ per piece is
       divided by. Newest amendment first; the first one per order wins (the
       `listMaterialBomTasks` rule). */
    s
      .from("material_bom_amendments")
      .select(
        "garment_order_id, amendment_no, " +
          "items:material_bom_amendment_items(item_id, style_ref_no, no_of_items, per_pieces, " +
          "slices:material_bom_amendment_item_slices(no_of_items, per_pieces, chosen))",
      )
      .in("garment_order_id", [...new Set(garmentOrderIds.filter(Boolean))])
      .order("amendment_no", { ascending: false }),
  ]);
  const err = uomRes.error ?? itemRes.error ?? procRes.error ?? bomRes.error;
  if (err) return { ok: false, error: `Could not read the sample rates' masters: ${err.message}` };

  const KG = new Set(["KG", "KGS", "KILOGRAM", "KILOGRAMS"]);
  index.kgUomIds = ((uomRes.data ?? []) as { id: string; code: string | null; name: string | null }[])
    .filter((u) => KG.has((u.code ?? "").trim().toUpperCase()) || KG.has((u.name ?? "").trim().toUpperCase()))
    .map((u) => u.id);
  for (const it of (itemRes.data ?? []) as { id: string; category_id: string | null; base_uom_id: string | null }[]) {
    index.items[it.id] = { category_id: it.category_id, base_uom_id: it.base_uom_id };
  }
  for (const p of (procRes.data ?? []) as { id: string; is_knitting: boolean | null; is_dyeing: boolean | null }[]) {
    index.processes[p.id] = { is_knitting: !!p.is_knitting, is_dyeing: !!p.is_dyeing };
  }
  type Fig = { no_of_items: number | string | null; per_pieces: number | string | null };
  type Bom = {
    garment_order_id: string | null;
    items: (Fig & { item_id: string | null; style_ref_no: string | null; slices: (Fig & { chosen: boolean | null })[] | null })[] | null;
  };
  const ratio = (f: Fig): number | null => {
    const a = f.no_of_items == null ? null : Number(f.no_of_items);
    const b = f.per_pieces == null ? null : Number(f.per_pieces);
    return a != null && b != null && a > 0 && b > 0 ? Math.round((a / b) * 10000) / 10000 : null;
  };
  for (const b of (bomRes.data ?? []) as unknown as Bom[]) {
    if (!b.garment_order_id || index.consumption[b.garment_order_id]) continue;
    const per: Record<string, { style: string; value: number | null }[]> = {};
    for (const it of b.items ?? []) {
      if (!it.item_id) continue;
      const style = (it.style_ref_no ?? "").trim().toUpperCase();
      const line = ratio(it);
      const chosen = (it.slices ?? []).filter((sl) => sl.chosen ?? true);
      // A chosen slice's own figure first, else the line's (`consumptionFor`).
      const figs = chosen.length ? chosen.map((sl) => ratio(sl) ?? line) : [line];
      for (const value of figs) (per[it.item_id] ??= []).push({ style, value });
    }
    index.consumption[b.garment_order_id] = per;
  }
  return { ok: true, index };
}
