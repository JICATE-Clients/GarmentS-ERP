import { requirePermission, can } from "@/lib/auth/server";
import { listRateAmendments, getPosWithLines } from "@/lib/purchase/extras-service";
import { RateAmendmentsClient } from "./rate-amendments-client";

export default async function RateAmendmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ po?: string }>;
}) {
  await requirePermission("materials_purchase", "view");
  const sp = await searchParams;
  const [rows, pos, canCreate, canEdit, canApprove] = await Promise.all([
    listRateAmendments(),
    getPosWithLines(),
    can("materials_purchase", "create"),
    can("materials_purchase", "edit"),
    can("materials_purchase", "approve"),
  ]);
  return (
    <RateAmendmentsClient rows={rows} pos={pos} canCreate={canCreate} canEdit={canEdit} canApprove={canApprove} initialPoId={sp.po ?? null} />
  );
}
