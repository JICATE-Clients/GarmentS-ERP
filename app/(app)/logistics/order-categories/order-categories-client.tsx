"use client";

import { useState, useTransition } from "react";
import { useCreateIntent } from "@/lib/use-create-intent";
import { useRouter } from "next/navigation";
import {
  assignCategory,
  unassignCategory,
} from "@/lib/logistics/export-categories/actions";
import type {
  AssignmentRow,
  OrderOption,
} from "@/lib/logistics/export-categories/service";
import type { ExportCategory } from "@/lib/logistics/export-categories/types";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { ListBand } from "@/components/ui/list-band";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Card, CardHeader, CardTitle, CardBody } from "@/components/ui/card";
import { DataTable, type Column } from "@/components/ui/data-table";
import { RowActions } from "@/components/ui/row-actions";
import { rowActionsColumn } from "@/components/ui/row-actions-column";
import { withCreatedColumns } from "@/components/ui/created-columns";

interface Props {
  assignments: AssignmentRow[];
  categories: Pick<ExportCategory, "id" | "name">[];
  orders: OrderOption[];
  canCreate: boolean;
  canDelete: boolean;
}

export function OrderCategoriesClient({
  assignments,
  categories,
  orders,
  canCreate,
  canDelete,
}: Props) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();

  const [formOpen, setFormOpen] = useState(false);
  useCreateIntent(() => setFormOpen(true));
  const [orderId, setOrderId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [notes, setNotes] = useState("");

  function resetForm() {
    setOrderId("");
    setCategoryId("");
    setNotes("");
    setFormOpen(false);
  }

  function handleAssign(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const result = await assignCategory({
        sales_order_id: orderId,
        category_id: categoryId,
        notes: notes.trim() || null,
      });
      if (result.ok) {
        success("Category assigned");
        resetForm();
        router.refresh();
      } else {
        toastError(result.error);
      }
    });
  }

  function handleUnassign(id: string) {
    startTransition(async () => {
      const result = await unassignCategory(id);
      if (result.ok) {
        success("Assignment removed");
        router.refresh();
      } else {
        toastError(result.error);
      }
    });
  }

  const columns: Column<AssignmentRow>[] = [
    {
      header: "Order",
      cell: (a) => (
        <span className="font-mono text-xs">{a.sales_orders?.order_number ?? "—"}</span>
      ),
    },
    {
      header: "Buyer",
      cell: (a) => <span className="text-sm">{a.sales_orders?.buyers?.name ?? "—"}</span>,
    },
    {
      header: "Category",
      cell: (a) => <span className="text-sm font-medium">{a.export_categories?.name ?? "—"}</span>,
    },
    {
      header: "Notes",
      cell: (a) => <span className="text-sm text-muted-foreground">{a.notes ?? "—"}</span>,
    },
    ...(canDelete
      ? [
          rowActionsColumn<AssignmentRow>((a) => (
            <RowActions
              onDelete={() => handleUnassign(a.id)}
              deleteLabel="Remove"
              isPending={isPending}
            />
          )),
        ]
      : []),
  ];

  /* THE SAMPLE ENTRY BAND (2026-11-30, "apply the status bar … globally"): the
     New button sits on the band, and the open form REPLACES the register (Raise
     PO / GRN / DC rule); its Cancel moved into the form's own header. */
  return canCreate && formOpen ? (
    <Card>
      <CardHeader>
        <CardTitle>Assign category to order</CardTitle>
        <Button variant="outline" size="md" onClick={resetForm}>
          Cancel
        </Button>
      </CardHeader>
      <CardBody>
        <form
          onSubmit={handleAssign}
          // ONE MARKER, NEVER A HANDLER — without it `isEditorScope()`
          // is false, Tab keeps native order and leaves the form.
          // See the `raagam-keyboard-contract` skill.
          data-focus-scope
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <div>
            <Label htmlFor="oc-order">Order *</Label>
            <Select id="oc-order" value={orderId} onChange={(e) => setOrderId(e.target.value)} required>
              <option value=""></option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.order_number ?? o.id.slice(0, 8)}
                  {o.buyers?.name ? ` — ${o.buyers.name}` : ""}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="oc-cat">Category *</Label>
            <Select id="oc-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
              <option value=""></option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="oc-notes">Notes</Label>
            <Input id="oc-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={isPending || !orderId || !categoryId}>
              {isPending ? "Assigning…" : "Assign"}
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  ) : (
    <ListBand title="Order Category Assignment" actions={canCreate ? <Button onClick={() => setFormOpen(true)}>Assign category</Button> : undefined}>
      <DataTable
        columns={withCreatedColumns(columns, assignments)}
        rows={assignments}
        getKey={(a) => a.id}
        empty="No category assignments yet."
      />
    </ListBand>
  );
}
