import { requirePermission } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { ListBand } from "@/components/ui/list-band";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { statusTone } from "@/lib/ui/status-tone";

// This queue lists only the two states still owed something: a NEW indent is
// moving towards stores (info) and an acknowledged one waits on fulfilment.
const INDENT_QUEUE_TONES = { open: "info", acknowledged: "warning" } as const;
import { fmtDate, fmtNumber } from "@/lib/format";
import Link from "next/link";
import { IndentApprovalActions } from "./indent-approval-actions";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { withCreators } from "@/lib/created-by";

type IndentRow = {
  id: string;
  code: string | null;
  department: string | null;
  required_date: string | null;
  status: string;
  created_at: string;
  /** Resolved to a name by `withCreators()`; `createdColumns` prints it. */
  created_by: string | null;
  line_count: number;
};

async function getPendingIndents(): Promise<IndentRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("purchase_indents")
    .select("id, code, department, required_date, status, created_at, created_by")
    .in("status", ["open", "acknowledged"])
    .order("created_at", { ascending: false });

  if (!data) return [];

  // get line counts
  const ids = data.map((d) => (d as { id: string }).id);
  if (ids.length === 0) return [];

  const { data: lines } = await supabase
    .from("purchase_indent_lines")
    .select("purchase_indent_id")
    .in("purchase_indent_id", ids);

  const countMap = new Map<string, number>();
  for (const l of (lines ?? []) as { purchase_indent_id: string }[]) {
    countMap.set(l.purchase_indent_id, (countMap.get(l.purchase_indent_id) ?? 0) + 1);
  }

  const rows = (data as Record<string, unknown>[]).map((d) => ({
    id: d.id as string,
    code: d.code as string | null,
    department: d.department as string | null,
    required_date: d.required_date as string | null,
    status: d.status as string,
    created_at: d.created_at as string,
    // Carried across the rebuild — a re-mapped row drops a column as silently
    // as a select that never asked for it (AGENTS.md names this shape).
    created_by: (d.created_by as string | null) ?? null,
    line_count: countMap.get(d.id as string) ?? 0,
  }));
  return withCreators(rows);
}

export default async function IndentApprovalPage() {
  await requirePermission("materials_purchase", "approve");
  const indents = await getPendingIndents();

  const columns: Column<IndentRow>[] = [
    {
      header: "Indent No",
      // font-semibold (client 2026-09-07, Archivo weight spec) — this list's
      // identifying column; the link colour/underline already carries the
      // "clickable" cue, so weight here is free to say "this is the row's
      // identity" instead of "this is navigation" (that reading is font-medium
      // in the spec, and would be redundant with the link styling anyway).
      cell: (r) => (
        <Link
          href={`/purchase/indents/${r.id}`}
          className="font-semibold text-primary hover:underline"
        >
          {r.code ?? "--"}
        </Link>
      ),
    },
    {
      header: "Department",
      cell: (r) => <span className="text-sm">{r.department ?? "--"}</span>,
    },
    {
      header: "Required Date",
      cell: (r) => (
        <span className="text-sm">{r.required_date ? fmtDate(r.required_date) : "--"}</span>
      ),
    },
    {
      header: "Items",
      align: "right",
      cell: (r) => (
        <span className="tabular-nums text-sm">{fmtNumber(r.line_count)}</span>
      ),
    },
    {
      header: "Status",
      cell: (r) => (
        <StatusPill tone={statusTone(r.status === "open" ? "open" : "acknowledged", INDENT_QUEUE_TONES)}>
          {r.status === "open" ? "Open" : "Acknowledged"}
        </StatusPill>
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
    {
      header: "",
      align: "right",
      cell: (r) => <IndentApprovalActions indentId={r.id} status={r.status} />,
    },
  ];

  return (
    /* The queue's header is the Sample Entry band (2026-11-30, "apply the status bar …
       globally"); the Card that framed the table went with it — the band's card is the frame. */
    <ListBand title="Indent Approval">
      <DataTable
        columns={withCreatedColumns(columns, indents)}
        rows={indents}
        getKey={(r) => r.id}
        empty="No indent is waiting for approval."
      />
    </ListBand>
  );
}
