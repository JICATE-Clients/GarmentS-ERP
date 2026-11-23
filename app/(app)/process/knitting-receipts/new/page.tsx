import { notFound } from "next/navigation";
import { requirePermission, can } from "@/lib/auth/server";
import { today } from "@/lib/calendar";
import { getProductionDcSetup } from "@/lib/stores/production-dc-service";
import { getKnitReceiptForEdit, getKnittingOrder, listKnittingOrders } from "@/lib/production/knitting-service";
import { knitReceiptEditBlock } from "@/lib/production/knitting-actions";
import type { KnittingOrder } from "@/lib/production/knitting-types";
import { getAppRules } from "@/lib/admin/app-rules";
import { KnitFabricGrn } from "../../knitting-hub/_components/knit-fabric-grn";

/**
 * Process ▸ Knitting ▸ New Fabric Receipt — the MULTI-ORDER FABRIC GRN (Session 3, 0846): one
 * knitter's DC against several Knitting Orders. `?orders=a,b`; `?order=a` (the link from a
 * Knitting Order) still lands with that order picked.
 *
 * `?edit=<receipt id>` (0884, D2) re-opens a posted Fabric Receipt in the same screen, filled —
 * one order, no Close. `knitting_receipt_edit_block` is asked once, here: its sentence (the
 * Processing DC to reverse first, a bill out of draft …) turns the screen read-only.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ order?: string; orders?: string; edit?: string }> }) {
  await requirePermission("stores", "edit");
  const sp = await searchParams;
  const editId = sp.edit?.trim() || null;
  const ids = editId ? [] : [...new Set((sp.orders ?? sp.order ?? "").split(",").map((x) => x.trim()).filter(Boolean))];
  const [list, setup, canEdit, docs, rules, receipt, block] = await Promise.all([
    listKnittingOrders(),
    getProductionDcSetup(),
    can("stores", "edit"),
    Promise.all(ids.map((id) => getKnittingOrder(id))),
    getAppRules(),
    editId ? getKnitReceiptForEdit(editId) : Promise.resolve(null),
    // Fail soft: an rpc error (0892 not applied yet) is the read-only sentence, never a crashed page.
    editId
      ? knitReceiptEditBlock(editId).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }))
      : Promise.resolve(null),
  ]);
  // Only orders whose yarn is out and not closed can take a Fabric Receipt.
  const open = list.filter((o) => o.status === "in_process" || o.status === "partially_received");
  const waiting = list.filter((o) => o.status === "issued");

  if (editId) {
    if (!receipt) notFound();
    const doc = await getKnittingOrder(receipt.order_id);
    if (!doc) notFound();
    return (
      <KnitFabricGrn
        // The receipt's own order, whatever its status — the block says why a closed one is final.
        orders={list.filter((o) => o.id === doc.id)}
        waiting={[]}
        docs={[doc]}
        stores={setup.stores}
        bins={setup.bins}
        canEdit={canEdit}
        today={today()}
        maxGainPct={rules.max_fabric_gain_pct}
        edit={{ ...receipt, block: block == null ? null : block.ok ? block.block : block.error }}
      />
    );
  }

  const openIds = new Set(open.map((o) => o.id));
  // One knitter per GRN: a hand-edited URL mixing knitters keeps the first order's knitter.
  const chosen = docs.filter((d): d is KnittingOrder => !!d && openIds.has(d.id));
  const sameKnitter = chosen.filter((d) => d.vendor_id === chosen[0]?.vendor_id);
  return (
    <KnitFabricGrn
      orders={open}
      waiting={waiting}
      docs={sameKnitter}
      stores={setup.stores}
      bins={setup.bins}
      canEdit={canEdit}
      today={today()}
      maxGainPct={rules.max_fabric_gain_pct}
    />
  );
}
