"use server";

import { can } from "@/lib/auth/server";
import { loadOrderSampleCostings } from "./order-samples";
import type { StyleSampleTrims } from "./bom-fill";
import { isDirectTrim, sampleTrimConsumption } from "./trims";

/**
 * Material BOM ▸ "Fill from Approved Sample" — the order's linked sample
 * costings' trims, per style line. Read only: the screen plans the fill
 * (`sampleBomFill`) and Save stores it, through the BOM's own save and its
 * `assertOrderWritable(orderId, "material_bom")` guard.
 *
 * `orderStyles` is every style ref of the order, linked or not, so the plan can
 * tell "every style uses it" from "only the linked one does".
 */
export async function loadOrderSampleTrims(
  garmentOrderId: string,
): Promise<{ ok: true; samples: StyleSampleTrims[]; orderStyles: string[] } | { ok: false; error: string }> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  const res = await loadOrderSampleCostings([garmentOrderId]);
  if (!res.ok) return res;
  const { links, records, labels, stylesOf } = res.data;
  const samples: StyleSampleTrims[] = links.map((l) => {
    const draft = records[l.cost_sheet_id]?.draft;
    const pieceName = new Map((draft?.pieces ?? []).map((p) => [p.key, p.piece_name] as const));
    return {
      style_ref_no: l.style_ref_no,
      label: labels[l.cost_sheet_id] ?? "Approved sample",
      trims: (draft?.trims ?? []).map((t) => ({
        item_id: t.item_id,
        description: t.description || null,
        // A Direct trim has no consumption to copy (its qty is hidden, maybe
        // stale) — null: the line is added with Items/Pcs blank.
        qty: sampleTrimConsumption(t),
        direct: isDirectTrim(t),
        piece: pieceName.get(t.piece_key) ?? null,
      })),
    };
  });
  return { ok: true, samples, orderStyles: stylesOf[garmentOrderId] ?? [] };
}
