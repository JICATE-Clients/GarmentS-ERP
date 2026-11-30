"use client";

import { PersonCell } from "@/components/ui/person-avatar";

import { useMemo, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { ToggleGroup } from "@/components/ui/segmented";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { Button } from "@/components/ui/button";
import { rowActionsColumn } from "@/components/ui/row-actions-column";
import CompletenessSheet from "./completeness-sheet";
import {
  bankDone,
  salaryDone,
  type PersonCompleteness,
} from "@/lib/hr/completeness-types";

/**
 * WHO STILL OWES A SALARY REGISTRY / A BANK ACCOUNT — one screen, two subjects.
 *
 * The client asked for both to appear in the HR sidebar so the pending count is
 * visible without opening people one at a time (2026-09-11). The two lists ask
 * the same question of the same people and differ only in which columns they
 * show and which predicate decides "done", so they are one component — the same
 * call `person-client.tsx` makes for Staff and Workers, and for the same reason:
 * two copies would drift the first time either changed.
 *
 * ## IT READS; IT DOES NOT EDIT
 *
 * A row opens the person's own record, which is where these fields live and
 * where every rule about them already is — the required holds, the duplicate
 * guard, the derived `monthly_salary` trigger. Editing a salary here would be a
 * second write path to the same columns, and the first divergence between them
 * would be silent.
 */
export type CompletenessKind = "salary" | "bank";

type Named = { id: string; name: string };

export default function CompletenessClient({
  kind,
  rows,
  departments,
  banks,
  allowanceTypes = [],
  personAllowances = {},
}: {
  kind: CompletenessKind;
  rows: PersonCompleteness[];
  departments: Named[];
  banks: Named[];
  /** Salary Registry only: Pay Setup's Allowance Types, and each person's standing lines. */
  allowanceTypes?: (Named & { inactive: boolean })[];
  personAllowances?: Record<string, { allowance_id: string; amount: number; rate_basis: "day" | "month" }[]>;
}) {
  /**
   * ALL, not Pending, is the opening view (client 2026-09-12: "not only pending
   * i can filter them so i want every staff and workers salary and bank details
   * here like filled pending and also filled").
   *
   * The screen started on Pending because the count was its whole point. It is
   * now also where these details are ENTERED and CHANGED, and a filter that
   * hides everyone already done makes the screen useless for the second job —
   * a filled record would vanish from the list the moment it was filled. The
   * count above the table still answers the original question, and it counts
   * the whole population rather than what the filter is showing.
   */
  // TWO LISTS, PENDING AND COMPLETED (user 2026-11-27: "remove the back line and filter line,
  // instead there should be 2 things Pending and Completed, so respective people show in
  // there"). The search box, the All / Pending / Complete pick and the Staff / Workers pick
  // went; the search and Staff / Workers pick came back on the RIGHT of the tabs (same day:
  // "right side of it, there can be those filters").
  const [state, setState] = useState<"pending" | "done">("pending");
  const [q, setQ] = useState("");
  const [who, setWho] = useState<"all" | "staff" | "worker">("all");
  /** The row whose sheet is open, or null. */
  const [editing, setEditing] = useState<PersonCompleteness | null>(null);

  const isSalary = kind === "salary";
  const done = isSalary ? salaryDone : bankDone;

  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of departments) m.set(d.id, d.name);
    for (const b of banks) m.set(b.id, b.name);
    return m;
  }, [departments, banks]);

  /**
   * INACTIVE PEOPLE ARE OUT OF THE COUNT, not merely filtered from the table.
   *
   * A left employee who never had bank details is not work owed to anybody, and
   * counting them would make the number permanently non-zero — a pending count
   * that can never reach zero is one nobody reads twice.
   */
  const live = useMemo(() => rows.filter((r) => r.isActive), [rows]);


  // THE TAB COUNTS FOLLOW THE FILTERS (user 2026-11-28: "staff / worker filter all 3 shows
  // same 271 pending"). They counted everyone whatever was picked, so Staff only still read
  // 271. Now Staff / Workers and the search narrow the counts and the table alike.
  const matched = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return live.filter((r) => {
      if (who !== "all" && r.kind !== who) return false;
      if (!needle) return true;
      return r.name.toLowerCase().includes(needle) || (r.code ?? "").toLowerCase().includes(needle);
    });
  }, [live, q, who]);
  const pendingCount = useMemo(() => matched.filter((r) => !done(r)).length, [matched, done]);
  const shown = useMemo(
    () => matched.filter((r) => (state === "pending" ? !done(r) : done(r))),
    [matched, state, done],
  );

  const money = (n: number) =>
    n > 0 ? n.toLocaleString("en-IN", { minimumFractionDigits: 2 }) : "—";

  const common: Column<PersonCompleteness>[] = [
    { header: "ID No", cell: (r) => r.code ?? "—" },
    { header: "Name", cell: (r) => <PersonCell name={r.name} person={`${r.kind}:${r.id}`} /> },
    {
      header: "Type",
      cell: (r) => (r.kind === "staff" ? "Staff" : "Worker"),
    },
    {
      header: "Department",
      cell: (r) => (r.departmentId ? (nameOf.get(r.departmentId) ?? "—") : "—"),
    },
  ];

  const specific: Column<PersonCompleteness>[] = isSalary
    ? [
        { header: "Gross (Statutory)", cell: (r) => money(r.statGross) },
        { header: "Gross (Actual)", cell: (r) => money(r.actGross) },
        { header: "ESI", cell: (r) => r.esiStatus ?? "—" },
        { header: "PF", cell: (r) => r.pfStatus ?? "—" },
      ]
    : [
        { header: "Pay Mode", cell: (r) => r.payMode ?? "—" },
        {
          header: "Bank",
          cell: (r) => (r.bankId ? (nameOf.get(r.bankId) ?? "—") : "—"),
        },
        { header: "Branch", cell: (r) => r.branch ?? "—" },
        { header: "A/c No", cell: (r) => r.acNo ?? "—" },
        { header: "IFSC", cell: (r) => r.ifsc ?? "—" },
      ];

  const columns: Column<PersonCompleteness>[] = [
    ...common,
    ...specific,
    {
      header: "Status",
      cell: (r) =>
        done(r) ? (
          <StatusPill tone="success">Complete</StatusPill>
        ) : (
          <StatusPill tone="warning">Pending</StatusPill>
        ),
    },
    /* A REAL BUTTON, not a whole-row link. The row used to navigate to the
       Staff list and nothing else — "if click nothing works" (client
       2026-09-12) — which was true: it landed on a list, not on the record.
       Through `rowActionsColumn` so the trailing action column gets the shared
       width and cell wrapper rather than a hand-rolled `header: ""`
       (LAYOUT.md §6a). The label is written out rather than an icon because it
       differs by row: an empty one is being FILLED IN, a full one EDITED. */
    rowActionsColumn<PersonCompleteness>((r) => (
      <Button variant="outline" size="sm" onClick={() => setEditing(r)}>
        {done(r) ? "Edit" : "Fill in"}
      </Button>
    )),
  ];

  const title = isSalary ? "Salary Registry" : "Bank Details";

  return (
    <div className="space-y-4">
      <PageHeader
        back={false}
        title={title}
        description={
          isSalary
            ? "Who still needs their pay heads entered"
            : "Who still needs an account for their pay to reach"
        }
      />

      {/* The count is the point of the screen, so each list says how many it holds. */}
      <div className="flex flex-wrap items-center gap-2">
      <ToggleGroup<"pending" | "done">
        label="Pending or completed"
        role="tablist"
        value={state}
        onChange={setState}
        options={[
          { value: "pending", label: `Pending (${pendingCount})` },
          { value: "done", label: `Completed (${matched.length - pendingCount})` },
        ]}
      />
        <div className="flex flex-wrap items-center gap-2 sm:ml-2">
          {/* `type="search"`: a query is not a stored value, so CAPITALS exempts it. */}
          <Input
            type="search"
            className="h-9 w-full sm:w-56"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label={`Search ${title}`}
            placeholder="Search name or ID"
          />
          <Select
            className="h-9 w-40"
            value={who}
            onChange={(e) => setWho(e.target.value as typeof who)}
            aria-label="Staff or workers"
          >
            <option value="all">Staff &amp; Workers</option>
            <option value="staff">Staff only</option>
            <option value="worker">Workers only</option>
          </Select>
        </div>
      </div>

      {/* The row's own button opens the sheet — see the last column. */}
      <DataTable
        // Splices Created Date / Created User in last before Status.
        columns={withCreatedColumns(columns, shown)}
        rows={shown}
        getKey={(r) => `${r.kind}:${r.id}`}
        // Spacing only, never smaller type: the first page's 10 people fit the screen without
        // the card scrolling (user 2026-11-27: "make them fit to that screen, it is lil bit scrolling").
        dense="spacing"
        // "Nothing pending" is only a claim when there is someone to be
        // pending. With nobody on file it would be vacuously true and read as
        // a real result — the trap an empty REPORT sets (AGENTS.md).
        empty={
          live.length === 0
            ? "No active staff or workers yet."
            : state === "pending"
              ? "Nothing pending - every active person has this filled in."
              : "Nobody completed yet."
        }
      />

      {editing && (
        <CompletenessSheet
          kind={kind}
          row={editing}
          banks={banks}
          allowanceTypes={allowanceTypes}
          allowances={personAllowances[`${editing.kind}:${editing.id}`] ?? []}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
