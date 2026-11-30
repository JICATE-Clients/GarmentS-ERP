import { ListBand } from "@/components/ui/list-band";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePermission, can } from "@/lib/auth/server";
import { buttonClasses } from "@/components/ui/button";
import { listDepartmentReturns } from "@/lib/stores/department-return-service";
import { DepartmentReturnsList } from "./_components/department-returns-list";

export default async function DepartmentReturnsPage() {
  await requirePermission("stores", "view");
  const [rows, canCreate, canEdit, canDelete] = await Promise.all([
    listDepartmentReturns(),
    can("stores", "create"),
    can("stores", "edit"),
    can("stores", "delete"),
  ]);
  return (
    <ListBand
      title="Department Return"
        actions={
          canCreate ? (
            <Link href="/purchase/department-returns/new" className={buttonClasses({ size: "md" })}>
              <Plus className="h-4 w-4" aria-hidden />
              Add Department Return
            </Link>
          ) : null
        }
    >
      {/* The list's header is the Sample Entry band (2026-11-30, Purchase wave). */}
      <DepartmentReturnsList rows={rows} canEdit={canEdit} canDelete={canDelete} />
    </ListBand>
  );
}
