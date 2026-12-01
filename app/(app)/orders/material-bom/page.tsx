import { requirePermission, can } from "@/lib/auth/server";
import {
  getMbaFormData,
  listBomCopySources,
  listMaterialBomTasks,
} from "@/lib/orders/material-bom-amendment/service";
import { orderLocks } from "@/lib/orders/order-locks";
import { overrideEditState } from "@/lib/orders/overrides/editor-state";
import { MbaMasterScreen } from "./mba-master-screen";

/**
 * Orders ▸ Material BOM — step 2 of the six-step garment order flow. It was
 * step 3 until Style left the menu on 2026-08-25 (the style is entered on the
 * order line now); `lib/nav/module-groups.ts` holds the sequence.
 *
 * TWO LISTS, and the distinction is the point of the screen. `tasks` is one row
 * per confirmed garment ORDER, marked Pending / Draft / Updated / Recalculate:
 * it is the merchandiser's work queue, and an order with no BOM has to appear in
 * it or "Pending" could never be shown for the case it describes. `boms` is the
 * documents themselves, so clicking a queue row can open the one that exists.
 */
export default async function MaterialBomPage() {
  await requirePermission("orders", "view");

  /* NOT EVERY PLAN (2026-12-01, "every child is getting loading … previously it worked").
     The plans themselves used to be read here, every one with every child, only so a
     click could find one — ~0.5 MB by December, growing weekly, timing out at times.
     The screen reads a plan when it is opened (`loadMaterialBomAmendment`). */
  const [tasks, copySources, data, canCreate, canEdit, canDelete, mCreate, mEdit, locks, overrideState] =
    await Promise.all([
      listMaterialBomTasks(),
      listBomCopySources(),
      getMbaFormData(),
      can("orders", "create"),
      can("orders", "edit"),
      can("orders", "delete"),
      can("masters", "create"),
      can("masters", "edit"),
      // Orders locked by an approved budget (Phase 5) — the editor's banner.
      orderLocks(undefined, "material_bom"),
      // The caller's live permission-override keys (0653) — null without one.
      overrideEditState(),
    ]);

  // No wrapper and no PageHeader here — the screen renders its own, and the
  // editor is an overlay that covers the whole viewport.
  return (
    <MbaMasterScreen
      tasks={tasks}
      copySources={copySources}
      data={data}
      perms={{ canCreate, canEdit, canDelete }}
      masterPerms={{ canCreate: mCreate, canEdit: mEdit }}
      orderLocks={locks.messages}
      raiseFor={locks.raiseFor}
      overrideState={overrideState}
    />
  );
}
