import { requirePermission, can } from "@/lib/auth/server";
import { CompletionForm } from "./completion-form";
import { createClient } from "@/lib/supabase/server";
import { ListBand } from "@/components/ui/list-band";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { fmtDate } from "@/lib/format";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { withCreators } from "@/lib/created-by";

type CompletionRow = {
  id: string;
  code: string | null;
  completion_type: string;
  upto_date: string | null;
  notes: string | null;
  created_at: string;
};

async function listCompletions(): Promise<CompletionRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("po_completions")
    .select("id, code, completion_type, upto_date, notes, created_at, created_by")
    .order("created_at", { ascending: false });
  return withCreators((data ?? []) as CompletionRow[]);
}

export default async function PoCompletionsPage() {
  await requirePermission("materials_purchase", "view");
  const [completions, canCreate] = await Promise.all([
    listCompletions(),
    can("materials_purchase", "create"),
  ]);

  const columns: Column<CompletionRow>[] = [
    {
      header: "Code",
      cell: (r) => <span className="font-medium">{r.code ?? "--"}</span>,
    },
    {
      header: "Type",
      cell: (r) => <span className="text-sm">{r.completion_type}</span>,
    },
    {
      header: "Upto Date",
      cell: (r) => (
        <span className="text-sm">{r.upto_date ? fmtDate(r.upto_date) : "--"}</span>
      ),
    },
    {
      header: "Notes",
      cell: (r) => (
        <span className="max-w-xs truncate text-sm text-muted-foreground">
          {r.notes ?? "--"}
        </span>
      ),
    },
    {
      header: "Created",
      cell: (r) => (
        <span className="text-xs text-muted-foreground">
          {fmtDate(r.created_at)}
        </span>
      ),
    },
  ];

  return (
    <ListBand title="PO Completions" actions={canCreate ? <CompletionForm /> : undefined}>
      {/* The list's header is the Sample Entry band (2026-11-30, Purchase wave); the
          "Completion Records" card around the table is gone — the band's card is its frame. */}
      <DataTable
        columns={withCreatedColumns(columns, completions)}
        rows={completions}
        getKey={(r) => r.id}
        empty="No completion records yet."
      />
    </ListBand>
  );
}
