"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DataTable, type Column } from "@/components/ui/data-table";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { PersonCell } from "@/components/ui/person-avatar";
import { StatusPill } from "@/components/ui/status-pill";
import { Tabs } from "@/components/ui/tabs";
import {
  AllowanceBulk,
  type BulkLine,
  type BulkPerson,
} from "./allowance-bulk";
import { fmtDate, fmtMoney } from "@/lib/format";
import { statusTone } from "@/lib/ui/status-tone";
import {
  COMP_STATUS_LABELS,
  type HrAdjustment,
  type HrCompEvent,
} from "@/lib/hr/extras-types";

/** One increment, with the rate it replaced: the same person's previous increment. */
type IncrementRow = HrCompEvent & { previous: number | null };

const personOf = (r: {
  employee_type: HrAdjustment["employee_type"];
  employee_id: string;
}) => `${r.employee_type}:${r.employee_id}`;

function withPrevious<T extends { created_at: string }>(
  rows: T[],
  groupOf: (r: T) => string,
  valueOf: (r: T) => number | null,
): (T & { previous: number | null })[] {
  // Oldest first, so each row can look back at the one before it in its group.
  const sorted = [...rows].sort((a, b) =>
    a.created_at.localeCompare(b.created_at),
  );
  const last = new Map<string, number | null>();
  const out = sorted.map((r) => {
    const g = groupOf(r);
    const previous = last.has(g) ? (last.get(g) ?? null) : null;
    last.set(g, valueOf(r));
    return { ...r, previous };
  });
  return out.reverse(); // newest change on top
}

/* Name only — the Staff & Workers filter above says which (user 2026-11-28, screenshot 154407). */
const person = (r: {
  employee_type: HrAdjustment["employee_type"];
  employee_id: string;
  employee_name: string | null;
}) => (
  <PersonCell
    name={r.employee_name}
    person={r.employee_type === "contractor" ? null : personOf(r)}
  >
    <span className="text-sm">{r.employee_name ?? "—"}</span>
  </PersonCell>
);

const money = (v: number | null | undefined) => (
  <span className="tabular-nums text-sm">{v == null ? "—" : fmtMoney(v)}</span>
);

/* NO TOTAL BOXES (user 2026-11-28, screenshot 154046: "remove these") — the register is the
   list and its two filters, nothing above them. */
/* TWO FILTERS, LIKE SALARY REGISTRY (user 2026-11-28, screenshot 153922: "see like this 2
   filter is enough"): a typed search and Staff & Workers / Staff only / Workers only — the same
   pair, same wording, as the People ▸ Salary Registry and Bank Details lists. It replaces the
   filter-per-column panel and the Name / Allowance dropdowns of the same day. */
type Who = "all" | "staff" | "worker";
const matchesWho = (
  who: Who,
  q: string,
  r: {
    employee_type: string;
    employee_name: string | null;
    employee_code?: string | null;
  },
) =>
  (who === "all" || r.employee_type === who) &&
  (!q.trim() ||
    (r.employee_name ?? "").toUpperCase().includes(q.trim().toUpperCase()));

function FilterPair({
  q,
  onQ,
  who,
  onWho,
  label,
}: {
  q: string;
  onQ: (v: string) => void;
  who: Who;
  onWho: (v: Who) => void;
  label: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* `type="search"`: a query is not a stored value, so CAPITALS exempts it. */}
      <Input
        type="search"
        className="h-9 w-full sm:w-56"
        value={q}
        onChange={(e) => onQ(e.target.value)}
        aria-label={`Search ${label}`}
        placeholder="Search name"
      />
      <Select
        className="h-9 w-48"
        value={who}
        onChange={(e) => onWho(e.target.value as Who)}
        aria-label="Staff or workers"
      >
        <option value="all">Staff &amp; Workers</option>
        <option value="staff">Staff only</option>
        <option value="worker">Workers only</option>
      </Select>
    </div>
  );
}

export function AmendmentsClient({
  people,
  allowanceTypes,
  current,
  canEdit,
  increments,
}: {
  people: BulkPerson[];
  allowanceTypes: { id: string; name: string }[];
  current: Record<string, Record<string, BulkLine>>;
  canEdit: boolean;
  increments: HrCompEvent[];
}) {
  const incrementRows: IncrementRow[] = useMemo(
    () => withPrevious(increments, personOf, (r) => r.new_rate),
    [increments],
  );
  const [iq, setIq] = useState("");
  const [iWho, setIWho] = useState<Who>("all");
  const incrementShown = incrementRows.filter((r) => matchesWho(iWho, iq, r));

  const incrementColumns: Column<IncrementRow>[] = [
    {
      header: "Code",
      cell: (r) => (
        <span className="font-mono text-xs font-medium">{r.code ?? "—"}</span>
      ),
    },
    { header: "Employee", cell: person },
    { header: "Previous rate", align: "right", cell: (r) => money(r.previous) },
    {
      header: "Increment",
      align: "right",
      cell: (r) => money(Number(r.amount)),
    },
    { header: "New rate", align: "right", cell: (r) => money(r.new_rate) },
    {
      header: "Effective",
      cell: (r) => (
        <span className="tabular-nums text-sm">
          {fmtDate(r.effective_date)}
        </span>
      ),
    },
    {
      header: "Reason",
      cell: (r) => <span className="text-sm">{r.reason ?? "—"}</span>,
    },
    {
      header: "Status",
      cell: (r) => (
        <StatusPill tone={statusTone(r.status)}>
          {COMP_STATUS_LABELS[r.status]}
        </StatusPill>
      ),
    },
  ];

  return (
    <Tabs
      defaultKey="allowances"
      items={[
        {
          key: "allowances",
          label: "Allowances",
          content: (
            <AllowanceBulk
              people={people}
              allowanceTypes={allowanceTypes}
              current={current}
              canEdit={canEdit}
            />
          ),
        },
        {
          key: "increments",
          label: "Increment Register",
          content: (
            <div className="space-y-3">
              <FilterPair
                q={iq}
                onQ={setIq}
                who={iWho}
                onWho={setIWho}
                label="Increment Register"
              />
              <DataTable
                columns={withCreatedColumns(incrementColumns, incrementRows)}
                rows={incrementShown}
                getKey={(r) => r.id}
                empty="No increments yet."
              />
            </div>
          ),
        },
      ]}
    />
  );
}
