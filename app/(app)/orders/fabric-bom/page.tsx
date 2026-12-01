import { requirePermission, can } from "@/lib/auth/server";
import {
  getFabricBomFormData,
  listFabricBomCopySources,
  listFabricBomTasks,
} from "@/lib/orders/fabric-bom/service";
import { orderLocks } from "@/lib/orders/order-locks";
import { overrideEditState } from "@/lib/orders/overrides/editor-state";
import { FabricBomScreen } from "./fabric-bom-screen";

/**
 * Orders ▸ Fabric BOM — step 3 of the client's order flow.
 *
 * TWO LISTS, and the distinction is the point of the screen — the same call
 * Material BOM's page records. `tasks` is one row per confirmed garment ORDER,
 * marked Pending / Draft / Updated / Recalculate: it is the merchandiser's work
 * queue, and an order with no BOM has to appear in it or "Pending" could never
 * be shown for the case it describes. `boms` is the documents themselves, so
 * clicking a queue row can open the one that exists.
 */
export default async function FabricBomPage() {
  await requirePermission("orders", "view");

  /* NOT EVERY PLAN (2026-12-01, "every child is getting loading … previously it worked").
     The plans used to be read here in full, only to open one or list Copy-from sources;
     the menu gets a light list and a plan is read when it is opened (`loadFabricBom`). */
  const [tasks, copySourceList, data, canCreate, canEdit, canDelete, locks, overrideState] = await Promise.all([
    listFabricBomTasks(),
    listFabricBomCopySources(),
    getFabricBomFormData(),
    can("orders", "create"),
    can("orders", "edit"),
    can("orders", "delete"),
    // Orders locked by an approved budget (Phase 5) — the editor's banner.
    orderLocks(undefined, "fabric_bom"),
    // The caller's live permission-override keys (0653) — null without one.
    overrideEditState(),
  ]);

  // No wrapper here — the screen renders its own PageHeader, and the editor is
  // an overlay that covers the whole viewport.
  return (
    <FabricBomScreen
      tasks={tasks}
      copySourceList={copySourceList}
      data={data}
      perms={{ canCreate, canEdit, canDelete }}
      orderLocks={locks.messages}
      raiseFor={locks.raiseFor}
      overrideState={overrideState}
    />
  );
}
