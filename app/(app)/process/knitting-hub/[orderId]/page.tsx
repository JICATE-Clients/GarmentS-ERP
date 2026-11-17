import { notFound } from "next/navigation";
import { requirePermission, can } from "@/lib/auth/server";
import { today } from "@/lib/calendar";
import { getProductionDcSetup } from "@/lib/stores/production-dc-service";
import { listBinStock } from "@/lib/stores/process-dc-service";
import { getKnitCandidates, getKnitGauges, getKnitOrderOptions, getKnitters, getKnittingOrder, listYarnAtKnitter } from "@/lib/production/knitting-service";
import { KnittingEditor } from "../_components/knitting-editor";
import { getKnitConfirmedRates } from "@/lib/process/rate-confirmation-service";

/** Yarn can still go out on these (a draft is issued and sent in the same click). */
const OPEN_FOR_DC = ["draft", "issued", "in_process", "partially_received"];

export default async function KnittingOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ send?: string }>;
}) {
  await requirePermission("stores", "view");
  const { orderId } = await params;
  // ?send=1 — opened from the list's Send Yarn icon: Send Qty starts at what is left to send.
  const { send } = await searchParams;
  const doc = await getKnittingOrder(orderId);
  if (!doc) notFound();
  // ONE SCREEN (user 2026-11-12): each yarn row picks its store · bin and shows what it holds.
  const dcOpen = OPEN_FOR_DC.includes(doc.status) && !doc.close_pending;
  const [choices, knitters, gauges, canEdit, cand, setup, binStock, atKnitter, confirmed] = await Promise.all([
    getKnitOrderOptions(),
    getKnitters(doc.vendor_id),
    getKnitGauges(),
    can("stores", "edit"),
    // Every RE on the order (0836) — its fabrics' picks come from each RE's own Fabric BOM.
    Promise.all(doc.res.map((re) => getKnitCandidates(re.id, doc.id).then((c) => ({ re: re.id, c })))),
    getProductionDcSetup(),
    dcOpen ? listBinStock({ withAge: true }) : Promise.resolve([]),
    dcOpen && doc.status !== "draft" ? listYarnAtKnitter(doc) : Promise.resolve([]),
    // 0859: the knitter's confirmed category rates — an enrichment, never a reason the order will not open.
    getKnitConfirmedRates(doc.vendor_id).catch(() => []),
  ]);
  return (
    <KnittingEditor
      doc={doc}
      orders={choices.orders}
      categories={choices.categories}
      knitters={knitters}
      gauges={gauges}
      initialCandidates={cand.flatMap(({ c }) => (c.ok ? c.candidates : []))}
      initialCustomers={Object.fromEntries(cand.map(({ re, c }) => [re, c.ok ? c.customer : null]))}
      today={today()}
      canEdit={canEdit}
      stores={setup.stores}
      bins={setup.bins}
      binStock={binStock}
      atKnitter={atKnitter}
      prefillSend={send === "1" && dcOpen}
      initialConfirmed={confirmed}
    />
  );
}
