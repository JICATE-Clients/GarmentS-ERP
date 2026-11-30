"use client";

import { useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldRow } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { DataTable, type Column } from "@/components/ui/data-table";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { StatusPill } from "@/components/ui/status-pill";
import { PersonCell } from "@/components/ui/person-avatar";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { useOpenIntent } from "@/lib/use-open-intent";
import { useTabResume } from "@/lib/workspace-tabs";
import { useCreateIntent } from "@/lib/use-create-intent";
import { fmtDate, fmtMoney } from "@/lib/format";
import { statusTone } from "@/lib/ui/status-tone";
import { requestAdvance, withdrawAdvance } from "@/lib/hr/advance-request-actions";
import { loadTimeoffPanel } from "@/lib/hr/timeoff-actions";
import { ADVANCE_STATUS_LABELS } from "@/lib/hr/extras-types";
import { personKey, type PersonOption } from "@/lib/hr/timeoff-types";
import type { AdvanceRequest, AdvanceType } from "@/lib/hr/advance-request-service";
import { PersonCombobox } from "@/components/hr/lifecycle/shared";
import { ApprovalTrail, Fact, type TimeoffPanel } from "@/components/hr/timeoff/shared";

/**
 * HR ▸ Pay ▸ Advance Requests (0936, user 2026-11-24: "people can request their
 * advances, like Time Off requests"). An employee asks — type, amount, how many
 * months to repay, from which month — and it walks Department HOD → HR Manager →
 * ED exactly as a leave does. Once approved it is an open advance on HR ▸ Pay ▸
 * Advances, and payroll cuts one instalment a month until it is cleared.
 */

type Draft = { person: string; loan_type_id: string; amount: string; instalments: string; recover_from: string; reason: string };

function nextMonth(): string {
  const d = new Date();
  const y = d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear();
  const m = d.getMonth() === 11 ? 1 : d.getMonth() + 2;
  return `${y}-${String(m).padStart(2, "0")}`;
}

const monthLabel = (iso: string | null) => {
  if (!iso) return "—";
  const [y, m] = iso.split("-");
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1]} ${y}`;
};

export function AdvanceRequestsScreen({
  rows,
  types,
  people,
  selfOnly,
  me,
}: {
  rows: AdvanceRequest[];
  types: AdvanceType[];
  people: PersonOption[];
  selfOnly: boolean;
  me: string | null;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();
  const blank = (): Draft => ({
    person: selfOnly ? (me ?? people[0]?.key ?? "") : "",
    loan_type_id: "",
    amount: "",
    instalments: "1",
    recover_from: nextMonth(),
    reason: "",
  });
  const [draft, setDraft] = useState<Draft>(blank);
  const [asking, setAsking] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [panel, setPanel] = useState<(TimeoffPanel & { id: string }) | null>(null);
  const [withdrawWhy, setWithdrawWhy] = useState("");
  const dirty = asking && (!!draft.amount || !!draft.reason.trim());
  useUnsavedGuard(dirty || isPending);

  const usable = useMemo(() => types.filter((t) => !t.blocked), [types]);
  const amount = Number(draft.amount) || 0;
  const months = Math.max(1, Math.round(Number(draft.instalments) || 1));
  const perMonth = amount > 0 ? Math.round((amount / months) * 100) / 100 : 0;
  const problem = !draft.person
    ? "Pick the person"
    : !(amount > 0)
      ? "Enter the amount"
      : months > 60
        ? "Repay over 1 to 60 months"
        : !draft.reason.trim()
          ? "Say what the advance is for"
          : null;

  function startAsk() {
    setDraft(blank());
    setAsking(true);
  }
  useCreateIntent(startAsk);

  function send() {
    startTransition(async () => {
      const r = await requestAdvance({
        person: draft.person,
        loan_type_id: draft.loan_type_id,
        amount,
        instalments: months,
        recover_from: draft.recover_from,
        reason: draft.reason,
      });
      if (!r.ok) return toastError(r.error);
      setAsking(false);
      success("Request sent - it now waits for approval");
      router.refresh();
    });
  }

  const open = rows.find((r) => r.id === openId) ?? null;
  function openRow(id: string) {
    setOpenId(id);
    setPanel(null);
    setWithdrawWhy("");
    loadTimeoffPanel("advance", id).then((p) => setPanel({ ...p, id }));
  }
  useOpenIntent(openRow);
  /* The tab remembers the open record (user 2026-11-30, "Keep My Place"). */
  const tabPath = usePathname();
  useTabResume(tabPath, openId ? `?open=${openId}` : null);

  function withdraw() {
    if (!open) return;
    startTransition(async () => {
      const r = await withdrawAdvance(open.id, withdrawWhy);
      if (!r.ok) return toastError(r.error);
      setOpenId(null);
      success("Request withdrawn");
      router.refresh();
    });
  }

  const columns: Column<AdvanceRequest>[] = [
    {
      header: "Person",
      cell: (r) => (
        <button type="button" className="text-left hover:underline" onClick={() => openRow(r.id)}>
          <PersonCell name={r.person_name} person={r.staff_id ? personKey("staff", r.staff_id) : r.worker_id ? personKey("worker", r.worker_id) : undefined}>
            <span className="font-medium">{r.person_name}</span>
          </PersonCell>
        </button>
      ),
    },
    { header: "Type", cell: (r) => r.type_name ?? "—" },
    { header: "Amount", align: "right", cell: (r) => fmtMoney(r.amount) },
    {
      header: "Repayment",
      cell: (r) => (
        <span className="text-sm">
          {r.instalments} × {fmtMoney(r.instalment_amount)}
          <span className="block text-xs text-muted-foreground">from {monthLabel(r.recover_from)}</span>
        </span>
      ),
    },
  ];
  const statusCol: Column<AdvanceRequest> = {
    header: "Status",
    cell: (r) => (
      <span className="flex flex-col items-start gap-0.5">
        <StatusPill tone={statusTone(r.status)}>{ADVANCE_STATUS_LABELS[r.status] ?? r.status}</StatusPill>
        {r.status === "pending" && r.stage && <span className="text-xs text-muted-foreground">with the {r.stage}</span>}
      </span>
    ),
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button onClick={startAsk}>+ Request Advance</Button>
      </div>

      <DataTable
        columns={[...withCreatedColumns(columns, rows), statusCol]}
        rows={rows}
        getKey={(r) => r.id}
        empty={selfOnly ? "You have not asked for an advance yet." : "No advance requests yet."}
      />

      {/* ── Ask ── */}
      <Sheet
        open={asking}
        onClose={() => setAsking(false)}
        title="Request an advance"
        size="sm"
        footer={
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{problem ?? "It goes to the department HOD first."}</span>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setAsking(false)}>
                Cancel
              </Button>
              <Button disabled={isPending || !!problem} onClick={send}>
                {isPending ? "Sending…" : "Send request"}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <Field label="Person" required>
            <PersonCombobox
              people={people}
              value={draft.person}
              onChange={(k) => setDraft((d) => ({ ...d, person: k }))}
              disabled={selfOnly}
            />
          </Field>
          <Field label="Advance type">
            <Select value={draft.loan_type_id} onChange={(e) => setDraft((d) => ({ ...d, loan_type_id: e.target.value }))}>
              <option value="">Salary advance</option>
              {usable.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </Field>
          <FieldRow>
            <Field label="Amount (₹)" w="code" required>
              <Input
                type="number"
                min={1}
                inputMode="decimal"
                decimals={2}
                value={draft.amount}
                onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value }))}
              />
            </Field>
            <Field label="Repay over (months)" w="code" required>
              <Input
                type="number"
                min={1}
                max={60}
                value={draft.instalments}
                onChange={(e) => setDraft((d) => ({ ...d, instalments: e.target.value }))}
              />
            </Field>
            <Field label="First deduction" w="code" required>
              <Input
                type="month"
                value={draft.recover_from}
                onChange={(e) => setDraft((d) => ({ ...d, recover_from: e.target.value }))}
              />
            </Field>
          </FieldRow>
          {perMonth > 0 && (
            <p className="rounded-control bg-primary/5 px-3 py-2 text-sm">
              {fmtMoney(perMonth)} a month for {months} month{months === 1 ? "" : "s"}, cut from salary from{" "}
              {monthLabel(draft.recover_from)}.
            </p>
          )}
          <Field label="What is it for?" required>
            <Textarea rows={3} value={draft.reason} onChange={(e) => setDraft((d) => ({ ...d, reason: e.target.value }))} />
          </Field>
        </div>
      </Sheet>

      {/* ── One request ── */}
      <Sheet
        open={!!open}
        onClose={() => setOpenId(null)}
        title={open ? `Advance request - ${open.person_name}` : "Advance request"}
        size="sm"
      >
        {open && (
          <div className="space-y-5">
            <dl className="space-y-1.5 text-sm">
              <Fact label="Code">{open.code ?? "—"}</Fact>
              <Fact label="Type">{open.type_name ?? "Salary advance"}</Fact>
              <Fact label="Amount">{fmtMoney(open.amount)}</Fact>
              <Fact label="Repayment">
                {open.instalments} × {fmtMoney(open.instalment_amount)} from {monthLabel(open.recover_from)}
              </Fact>
              <Fact label="Repaid so far">{fmtMoney(open.repaid_amount)}</Fact>
              <Fact label="Reason">{open.reason ?? "—"}</Fact>
              <Fact label="Asked on">{fmtDate(open.created_at)}</Fact>
              <Fact label="Status">
                <StatusPill tone={statusTone(open.status)}>{ADVANCE_STATUS_LABELS[open.status] ?? open.status}</StatusPill>
              </Fact>
              {open.decision_remark && <Fact label="Remark">{open.decision_remark}</Fact>}
            </dl>
            {panel?.id === open.id ? (
              <ApprovalTrail
                panel={panel}
                subjectPath="/hr/advance-requests"
                onDone={() => {
                  setOpenId(null);
                  router.refresh();
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Loading the approval flow…</p>
            )}
            {open.status === "pending" && (
              <div className="space-y-2 border-t border-border pt-4">
                <Field label="Withdraw - why?">
                  <Input value={withdrawWhy} onChange={(e) => setWithdrawWhy(e.target.value)} />
                </Field>
                <Button variant="outline" disabled={isPending || !withdrawWhy.trim()} onClick={withdraw}>
                  Withdraw request
                </Button>
              </div>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
