import "server-only";
import { createClient } from "@/lib/supabase/server";
import { withCreators } from "@/lib/created-by";

/**
 * PROCESS ▸ PROCESSING ▸ FABRIC RETURNS (0877, doc/process/processing-store-plan.md gap 4) — fabric a
 * processor sends back UNPROCESSED, at the stage it was sent at. The document is a `dc_returns` row on
 * a processing DC (written only by `processing_fabric_return_post`); Delivery Return lists the
 * General-DC ones.
 */
export type FabricReturnRow = {
  id: string;
  code: string | null;
  return_date: string;
  dc_id: string;
  dc_code: string | null;
  order_code: string | null;
  process_name: string | null;
  vendor_name: string | null;
  party_dc_no: string | null;
  returned_kg: number;
  created_at: string;
  created_by: string | null;
};

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/** Every fabric return of this unit (RLS), in entry order. */
export async function listFabricReturns(): Promise<FabricReturnRow[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("dc_returns")
    .select("id, code, return_date, delivery_challan_id, party_dc_no, created_at, created_by")
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Fabric returns: ${error.message}`);
  const rows = (data ?? []) as { id: string; code: string | null; return_date: string; delivery_challan_id: string; party_dc_no: string | null; created_at: string; created_by: string | null }[];
  if (!rows.length) return [];
  const dcIds = [...new Set(rows.map((r) => r.delivery_challan_id))];
  const [dcRes, lineRes] = await Promise.all([
    s
      .from("delivery_challans")
      .select("id, code, dc_kind, po:process_orders!process_order_id(code, process_type, process_id, process:processes!process_id(name), vendor:master_vendors!vendor_id(name))")
      .in("id", dcIds)
      .eq("dc_kind", "process"),
    s.from("dc_return_lines").select("return_id, returned_qty").in("return_id", rows.map((r) => r.id)),
  ]);
  if (dcRes.error) throw new Error(`Fabric returns: ${dcRes.error.message}`);
  if (lineRes.error) throw new Error(`Fabric return lines: ${lineRes.error.message}`);
  type Po = { code: string | null; process_type: string; process_id: string | null; process: { name: string } | { name: string }[] | null; vendor: { name: string } | { name: string }[] | null };
  const dcs = new Map<string, { code: string | null; po: Po | null }>();
  for (const d of (dcRes.data ?? []) as unknown as { id: string; code: string | null; po: Po | Po[] | null }[]) {
    const po = one(d.po);
    if (!po || !po.process_id || po.process_type === "knitting") continue;
    dcs.set(d.id, { code: d.code, po });
  }
  const kg = new Map<string, number>();
  for (const l of (lineRes.data ?? []) as { return_id: string; returned_qty: number | string }[]) kg.set(l.return_id, (kg.get(l.return_id) ?? 0) + (Number(l.returned_qty) || 0));
  return withCreators(
    rows
      .filter((r) => dcs.has(r.delivery_challan_id))
      .map((r) => {
        const dc = dcs.get(r.delivery_challan_id)!;
        return {
          id: r.id,
          code: r.code,
          return_date: r.return_date,
          dc_id: r.delivery_challan_id,
          dc_code: dc.code,
          order_code: dc.po?.code ?? null,
          process_name: one(dc.po?.process)?.name ?? null,
          vendor_name: one(dc.po?.vendor)?.name ?? null,
          party_dc_no: r.party_dc_no,
          returned_kg: Math.round((kg.get(r.id) ?? 0) * 1000) / 1000,
          created_at: r.created_at,
          created_by: r.created_by,
        };
      }),
  );
}

/** Unprocessed kg returned per processing-order line — Processing Analysis subtracts it from "at vendor". */
export async function returnedKgByOrderLine(orderLineIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!orderLineIds.length) return out;
  const s = await createClient();
  const { data: dl } = await s.from("dc_line_items").select("id, process_order_line_id").in("process_order_line_id", orderLineIds);
  const lineOf = new Map(((dl ?? []) as { id: string; process_order_line_id: string }[]).map((x) => [x.id, x.process_order_line_id]));
  if (!lineOf.size) return out;
  const { data: rl } = await s.from("dc_return_lines").select("dc_line_id, returned_qty").in("dc_line_id", [...lineOf.keys()]);
  for (const r of (rl ?? []) as { dc_line_id: string; returned_qty: number | string }[]) {
    const ol = lineOf.get(r.dc_line_id);
    if (ol) out.set(ol, Math.round(((out.get(ol) ?? 0) + (Number(r.returned_qty) || 0)) * 1000) / 1000);
  }
  return out;
}
