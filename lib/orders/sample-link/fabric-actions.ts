"use server";

import { can } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { gramsOf, num } from "@/lib/sales/sample-costing/calc";
import { loadOrderSampleCostings } from "./order-samples";
import type { StyleSampleFabrics } from "./fabric-bom-fill";

/**
 * Fabric BOM ▸ "Fill from Approved Sample" — the order's linked sample
 * costings' FABRIC tab, per style line, as `sampleFabricBomFill` reads it.
 * Read only: the screen plans and applies the fill, and Save stores it through
 * the BOM's own save and its `assertOrderWritable(orderId, "fabric_bom")` guard.
 *
 * Grams are worked out HERE with the costing's own `gramsOf` (L × W × GSM ÷
 * 10 000 once all three are in, else the typed weight), so the BOM is handed
 * the figure the costing priced, never a second derivation of it.
 *
 * Reads go through `loadOrderSampleCostings` (bom-budget's one reader of the
 * link; 0851/0853 open approved samples to `orders:view`), plus the structure
 * names for the messages.
 */
export async function loadOrderSampleFabrics(
  garmentOrderId: string,
): Promise<{ ok: true; samples: StyleSampleFabrics[] } | { ok: false; error: string }> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  const res = await loadOrderSampleCostings([garmentOrderId]);
  if (!res.ok) return res;
  const { links, records, labels } = res.data;

  const structureIds = [
    ...new Set(
      links.flatMap((l) => (records[l.cost_sheet_id]?.draft.fabrics ?? []).map((f) => f.fabric_id)).filter((v): v is string => !!v),
    ),
  ];
  const names = new Map<string, string>();
  if (structureIds.length) {
    const s = await createClient();
    const { data, error } = await s.from("categories").select("id, name").in("id", structureIds);
    // The names are for the messages only; without them the fill still runs.
    if (error) console.error("[sample-fabric-fill] structure names:", error.message);
    for (const c of (data ?? []) as { id: string; name: string | null }[]) if (c.name) names.set(c.id, c.name);
  }

  const samples: StyleSampleFabrics[] = links.map((l) => {
    const draft = records[l.cost_sheet_id]?.draft;
    // 0941: a Direct costing marks every fabric direct to price it by its typed ₹/kg —
    // that is not "bought in", so the fill is told which it was (Part D).
    const allIn = draft?.header.costing_mode === "direct";
    const coordinateOf = new Map((draft?.pieces ?? []).map((p) => [p.key, p.coordinate_id] as const));
    return {
      style_ref_no: l.style_ref_no,
      label: labels[l.cost_sheet_id] ?? "Approved sample",
      fabrics: (draft?.fabrics ?? []).map((f) => ({
        structure_id: f.fabric_id,
        structure_name: f.fabric_id ? (names.get(f.fabric_id) ?? null) : null,
        quality: f.quality ?? "",
        is_direct: !!f.is_direct && !allIn,
        priced_all_in: allIn,
        process_loss_pct: num(f.process_loss_pct),
        knitting_rated: (num(f.knitting_rate) ?? 0) > 0,
        processes: f.processes
          .filter((p) => p.process_id || p.process_name.trim())
          .map((p) => ({ process_id: p.process_id, name: p.process_name })),
        yarns: f.yarns
          .filter((y) => y.item_id || y.yarn_name.trim())
          .map((y) => ({ item_id: y.item_id, name: y.yarn_name, mix_pct: num(y.mix_pct) })),
        weights: (draft?.weights ?? [])
          .filter((w) => w.fabric_key === f.key && w.component_ids.length > 0)
          .map((w) => ({
            coordinate_id: coordinateOf.get(w.piece_key) ?? null,
            component_ids: w.component_ids,
            size_name: w.size_name,
            grams: gramsOf(w),
            length_cm: positive(w.length_cm),
            width_cm: positive(w.width_cm),
          }))
          .filter((w) => w.grams != null || w.length_cm != null || w.width_cm != null),
      })),
    };
  });
  return { ok: true, samples };
}

const positive = (v: string): number | null => {
  const n = num(v);
  return n != null && n > 0 ? n : null;
};
