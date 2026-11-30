import Link from "next/link";
import { requirePermission, can } from "@/lib/auth/server";
import { getTaActivities, getTaActivityTypes } from "@/lib/orders/ta-activities/service";
import { Button } from "@/components/ui/button";
import { TaMastersClient } from "./ta-masters-client";

export default async function TaActivityPage() {
  await requirePermission("orders", "view");

  const [activities, types, canCreate, canEdit, canDelete, mCreate, mEdit] =
    await Promise.all([
      getTaActivities(),
      getTaActivityTypes(),
      can("orders", "create"),
      can("orders", "edit"),
      can("orders", "delete"),
      can("masters", "create"),
      can("masters", "edit"),
    ]);

  return (
    // THE SAMPLE ENTRY BAND (2026-11-30, Orders wave): the client draws it.
    <TaMastersClient
      activities={activities}
      types={types}
      canCreate={canCreate}
      canEdit={canEdit}
      canDelete={canDelete}
      masterCanCreate={mCreate}
      masterCanEdit={mEdit}
      back={
        <Link href="/orders">
          <Button variant="outline" size="md">
            ← Orders
          </Button>
        </Link>
      }
    />
  );
}
