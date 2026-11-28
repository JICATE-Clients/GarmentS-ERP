"use client";

import { PersonCell } from "@/components/ui/person-avatar";

import { useState, useTransition } from "react";
import { useCreateIntent } from "@/lib/use-create-intent";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Card, CardHeader, CardTitle, CardBody } from "@/components/ui/card";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill, type StatusTone } from "@/components/ui/status-pill";
import { statusTone } from "@/lib/ui/status-tone";
import { useToast } from "@/components/ui/toast";
import { fmtNumber } from "@/lib/format";
import { createAdjustment, endAdjustment, deleteAdjustment } from "@/lib/hr/extras-actions";
import {
  ADJUSTMENT_KINDS,
  ADJUSTMENT_KIND_LABELS,
  EMPLOYEE_TYPE_LABELS,
  type AdjustmentKind,
} from "@/lib/hr/extras-types";
import type { HrAdjustment } from "@/lib/hr/extras-types";
import type { EmployeeOption } from "@/lib/hr/extras-service";
import { withCreatedColumns } from "@/components/ui/created-columns";
import Link from "next/link";

type TypeOption = { id: string; name: string };

interface Props {
  rows: HrAdjustment[];
  employees: EmployeeOption[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  types: Record<AdjustmentKind, TypeOption[]>;
}

export function AdjustmentsClient({ rows, employees, canCreate, canEdit, canDelete, types }: Props) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  useCreateIntent(() => setOpen(true));

  const [empKey, setEmpKey] = useState("");
  const [kind, setKind] = useState<AdjustmentKind>("allowance");
  const [typeId, setTypeId] = useState("");
  const typeOptions = types[kind] ?? [];
  const picked = typeOptions.find((t) => t.id === typeId) ?? null;
  const [amount, setAmount] = useState("");
  const [month, setMonth] = useState("");
  const [recurring, setRecurring] = useState(false);

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) {
    startTransition(async () => {
      const r = await fn();
      if (r.ok) {
        success(ok);
        router.refresh();
      } else toastError(r.error ?? "Action failed");
    });
  }

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const emp = employees.find((x) => `${x.type}:${x.id}` === empKey);
    if (!emp) {
      toastError("Select an employee");
      return;
    }
    if (!picked) {
      toastError(`Pick the ${kind} type`);
      return;
    }
    startTransition(async () => {
      const r = await createAdjustment({
        employee_type: emp.type,
        employee_id: emp.id,
        employee_name: emp.name,
        kind,
        label: picked.name,
        allowance_id: kind === "allowance" ? picked.id : null,
        deduction_id: kind === "deduction" ? picked.id : null,
        amount: parseFloat(amount) || 0,
        effective_month: month || null,
        recurring,
      });
      if (r.ok) {
        success("Adjustment created");
        setEmpKey(""); setKind("allowance"); setTypeId(""); setAmount(""); setMonth(""); setRecurring(false);
        setOpen(false);
        router.refresh();
      } else toastError(r.error);
    });
  }

  const columns: Column<HrAdjustment>[] = [
    { header: "Code", cell: (r) => <span className="font-mono text-xs font-medium">{r.code ?? "—"}</span> },
    {
      header: "Employee",
      cell: (r) => (
        <PersonCell name={r.employee_name} person={r.employee_type === "contractor" ? null : `${r.employee_type}:${r.employee_id}`}>
          <span className="text-sm">{r.employee_name ?? "—"} <span className="text-xs text-muted-foreground">({EMPLOYEE_TYPE_LABELS[r.employee_type]})</span></span>
        </PersonCell>
      ),
    },
    { header: "Kind", cell: (r) => <span className="text-sm">{ADJUSTMENT_KIND_LABELS[r.kind]}</span> },
    { header: "Type", cell: (r) => <span className="text-sm">{r.label}{r.recurring ? " · recurring" : ""}</span> },
    { header: "Amount", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.amount)}</span> },
    { header: "Status", cell: (r) => <StatusPill tone={statusTone(r.status === "active" ? "active" : "ended")}>{r.status === "active" ? "Active" : "Ended"}</StatusPill> },
    {
      header: "Actions",
      cell: (r) => (
        <div className="flex flex-wrap gap-1">
          {canEdit && r.status === "active" && (
            <Button size="sm" variant="subtle" className="px-2 text-xs" disabled={isPending} onClick={() => run(() => endAdjustment(r.id), "Ended")}>End</Button>
          )}
          {canDelete && (
            <Button size="sm" variant="outline" className="px-2 text-xs text-danger hover:border-danger" disabled={isPending} onClick={() => run(() => deleteAdjustment(r.id), "Deleted")}>Del</Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      {canCreate &&
        (open ? (
          <Card>
            <CardHeader>
              <CardTitle>New allowance / deduction</CardTitle>
              <Button variant="outline" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            </CardHeader>
            <CardBody>
              <form onSubmit={handleCreate} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="sm:col-span-2">
                    <Label htmlFor="aj-emp">Employee</Label>
                    <Select id="aj-emp" value={empKey} onChange={(e) => setEmpKey(e.target.value)}>
                      <option value=""></option>
                      {employees.map((x) => <option key={`${x.type}:${x.id}`} value={`${x.type}:${x.id}`} data-person={x.type === "contractor" ? undefined : `${x.type}:${x.id}`}>[{EMPLOYEE_TYPE_LABELS[x.type]}] {x.name}</option>)}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="aj-kind">Kind</Label>
                    <Select id="aj-kind" value={kind} onChange={(e) => { setKind(e.target.value as AdjustmentKind); setTypeId(""); }}>
                      {ADJUSTMENT_KINDS.map((k) => <option key={k} value={k}>{ADJUSTMENT_KIND_LABELS[k]}</option>)}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="aj-type">{kind === "allowance" ? "Allowance type" : "Deduction type"}</Label>
                    <Select id="aj-type" value={typeId} onChange={(e) => setTypeId(e.target.value)} required>
                      <option value=""></option>
                      {typeOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </Select>
                    {typeOptions.length === 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        No {kind} types yet - add them on <Link href={`/hr/pay-setup?tab=${kind === "allowance" ? "allowances" : "deductions"}`} className="text-primary hover:underline">Pay Setup</Link>.
                      </p>
                    )}
                  </div>
                  <div><Label htmlFor="aj-amt">Amount</Label><Input id="aj-amt" type="number" min="0" step="0.01" decimals={2} value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
                  <div><Label htmlFor="aj-month">Effective month</Label><Input id="aj-month" type="date" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
                  <div className="flex items-end">
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} /> Recurring
                    </label>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                  <Button type="submit" disabled={isPending}>{isPending ? "Saving…" : "Create"}</Button>
                </div>
              </form>
            </CardBody>
          </Card>
        ) : (
          <div className="flex justify-end"><Button onClick={() => setOpen(true)}>New adjustment</Button></div>
        ))}
      <DataTable columns={withCreatedColumns(columns, rows)} rows={rows} getKey={(r) => r.id} empty="No allowances/deductions yet." />
    </div>
  );
}
