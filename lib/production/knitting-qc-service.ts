import "server-only";
import { createClient } from "@/lib/supabase/server";
import { withCreators } from "@/lib/created-by";

/**
 * PROCESS ▸ KNITTING ▸ PENDING QC (user 2026-11-19). Knitted fabric received on a Fabric
 * Receipt with QC = Pending sits here — counted against its Knitting Order, but in no stock,
 * no bin and on no bill — until the inspector decides: Passed goes into the bins chosen here,
 * Failed goes back on a Rejection or Replacement DC. The knitting twin of Stores ▸ Pending QC
 * (0791, `listPendingQcLines`).
 *
 * Unit-scoped by RLS (a receipt line follows its receipt), oldest first — the fabric that has
 * waited longest at the gate is the first to inspect.
 */
export type KnitPendingQcLine = {
  id: string;
  receipt_id: string;
  receipt_code: string | null;
  receipt_date: string | null;
  order_id: string | null;
  order_code: string | null;
  re_no: string | null;
  knitter: string | null;
  fabric_name: string;
  dia: string | null;
  rolls: number | null;
  net_kg: number;
  lot_no: string | null;
  store_id: string | null;
  created_at: string | null;
  created_by: string | null;
  created_by_name?: string | null;
};

type Named = { name: string | null } | null;
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

export async function listKnitPendingQcLines(): Promise<KnitPendingQcLine[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("knitting_receipt_fabrics")
    .select(
      "id, receipt_id, rolls, net_kg, received_dia, lot_no, store_id, " +
        "item:items!fabric_item_id(name), " +
        "kf:process_order_knit_fabrics!knit_fabric_id(knit_dia, fso:sales_orders!sales_order_id(order_number)), " +
        "receipt:knitting_receipts!receipt_id(code, receipt_date, created_at, created_by, process_order_id, " +
        "ko:process_orders!process_order_id(code, vendor:master_vendors!vendor_id(name), so:sales_orders!sales_order_id(order_number)))",
    )
    .eq("qc_status", "pending");
  // A FAILED QUERY IS AN ERROR, NOT AN EMPTY LIST — an empty queue reads as "all inspected".
  if (error) throw new Error(`Knitting Pending QC: ${error.message}`);

  type Row = {
    id: string;
    receipt_id: string;
    rolls: number | null;
    net_kg: number | string | null;
    received_dia: string | null;
    lot_no: string | null;
    store_id: string | null;
    item: unknown;
    kf: unknown;
    receipt: unknown;
  };
  const rows = ((data ?? []) as unknown as Row[]).map((r) => {
    const rc = one(
      r.receipt as {
        code: string | null;
        receipt_date: string | null;
        created_at: string | null;
        created_by: string | null;
        process_order_id: string | null;
        ko: unknown;
      } | null,
    );
    const ko = one(rc?.ko as { code: string | null; vendor: unknown; so: unknown } | null);
    const kf = one(r.kf as { knit_dia: string | null; fso: unknown } | null);
    const re =
      one(kf?.fso as { order_number: string | null } | null)?.order_number ??
      one(ko?.so as { order_number: string | null } | null)?.order_number ??
      null;
    return {
      id: r.id,
      receipt_id: r.receipt_id,
      receipt_code: rc?.code ?? null,
      receipt_date: rc?.receipt_date ?? null,
      order_id: rc?.process_order_id ?? null,
      order_code: ko?.code ?? null,
      re_no: re,
      knitter: one(ko?.vendor as Named)?.name ?? null,
      fabric_name: one(r.item as Named)?.name ?? "—",
      dia: r.received_dia ?? kf?.knit_dia ?? null,
      rolls: r.rolls,
      net_kg: Number(r.net_kg) || 0,
      lot_no: r.lot_no,
      store_id: r.store_id,
      created_at: rc?.created_at ?? null,
      created_by: rc?.created_by ?? null,
    } satisfies KnitPendingQcLine;
  });
  // The receipt's creator — the line has none of its own (AGENTS.md "Created Date / Created User").
  rows.sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || (a.receipt_code ?? "").localeCompare(b.receipt_code ?? ""));
  return withCreators(rows);
}
