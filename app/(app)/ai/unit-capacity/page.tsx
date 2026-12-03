import { notFound } from "next/navigation";
import { can, requirePermission } from "@/lib/auth/server";
import { aiFeaturesEnabled } from "@/lib/ai/feature-flag";
import { listCapacityUnits, listUnitCapacity } from "@/lib/ai/capacity/service";
import { PageHeader } from "@/components/ui/page-header";
import { UnitCapacityScreen } from "@/components/ai/unit-capacity-screen";

export const metadata = { title: "Unit Capacity" };

/** GarmentS-only (5000). Off — a 404, not an empty page — unless AI_FEATURES=on. */
export default async function Page() {
  if (!aiFeaturesEnabled()) notFound();
  await requirePermission("masters", "view");
  const [{ installed, rows }, units, canCreate, canEdit, canDelete] = await Promise.all([
    listUnitCapacity(),
    listCapacityUnits(),
    can("masters", "create"),
    can("masters", "edit"),
    can("masters", "delete"),
  ]);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Unit Capacity"
        description="What each production unit can sew in a day. Ask GarmentS reads this to answer capacity questions."
      />
      {installed ? (
        <UnitCapacityScreen rows={rows} units={units} perms={{ canCreate, canEdit, canDelete }} />
      ) : (
        <p className="text-sm text-warning">Unit capacity is not installed in this database yet (migration 5000).</p>
      )}
    </div>
  );
}
