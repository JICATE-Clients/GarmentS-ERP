import "server-only";
import { createClient } from "@/lib/supabase/server";
import { withCreators } from "@/lib/created-by";
import type { AdvanceStatus } from "./extras-types";

/**
 * HR ▸ Pay ▸ Advance Requests (0936). Every advance an employee asked for — or HR
 * asked for on their behalf — with its type, repayment plan and where its approval
 * stands. The register of what is owed stays on HR ▸ Pay ▸ Advances.
 */

export type AdvanceRequest = {
  id: string;
  code: string | null;
  staff_id: string | null;
  worker_id: string | null;
  person_name: string;
  type_name: string | null;
  amount: number;
  instalments: number;
  instalment_amount: number;
  recover_from: string | null;
  reason: string | null;
  status: AdvanceStatus;
  repaid_amount: number;
  decision_remark: string | null;
  /** Which stage a pending request waits on (Department HOD / HR Manager / ED). */
  stage: string | null;
  created_by: string | null;
  created_by_name?: string | null;
  created_at: string;
};

export type AdvanceType = { id: string; name: string; kind: string | null; blocked: boolean };

export async function listAdvanceTypes(): Promise<AdvanceType[]> {
  const s = await createClient();
  const { data, error } = await s
    // unbounded-read: exempt -- a handful of advance / loan types, a master that cannot reach 1000
    .from("advance_loan_types")
    .select("id, short_name, loan_type, inactive")
    .order("short_name");
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: string; short_name: string; loan_type: string | null; inactive: boolean }[]).map((t) => ({
    id: t.id,
    name: t.short_name,
    kind: t.loan_type,
    blocked: !!t.inactive,
  }));
}

/** Requests only — rows raised through the request flow (they carry an instalment plan). */
export async function listAdvanceRequests(): Promise<AdvanceRequest[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("hr_advances")
    .select(
      "id, code, employee_type, employee_id, employee_name, amount, instalments, instalment_amount, recover_from, reason, status, repaid_amount, decision_remark, requested_by, created_by, created_at, advance_loan_types(short_name)",
    )
    .not("requested_by", "is", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  type Row = {
    id: string;
    code: string | null;
    employee_type: "staff" | "worker" | "contractor";
    employee_id: string;
    employee_name: string | null;
    amount: number;
    instalments: number | null;
    instalment_amount: number | null;
    recover_from: string | null;
    reason: string | null;
    status: AdvanceStatus;
    repaid_amount: number;
    decision_remark: string | null;
    created_by: string | null;
    created_at: string;
    advance_loan_types: { short_name: string } | null;
  };
  const rows = (data ?? []) as unknown as Row[];
  const pending = rows.filter((r) => r.status === "pending").map((r) => r.id);
  const stages = new Map<string, string>();
  if (pending.length) {
    const { data: st } = await s.rpc("hr_approval_stage", { p_subject_table: "hr_advances", p_ids: pending });
    for (const x of (st ?? []) as { subject_id: string; step_label: string | null }[]) {
      if (x.step_label) stages.set(x.subject_id, x.step_label);
    }
  }
  return withCreators(
    rows.map((r) => ({
      id: r.id,
      code: r.code,
      staff_id: r.employee_type === "staff" ? r.employee_id : null,
      worker_id: r.employee_type === "worker" ? r.employee_id : null,
      person_name: r.employee_name ?? "—",
      type_name: r.advance_loan_types?.short_name ?? null,
      amount: Number(r.amount ?? 0),
      instalments: Number(r.instalments ?? 1),
      instalment_amount: Number(r.instalment_amount ?? r.amount ?? 0),
      recover_from: r.recover_from,
      reason: r.reason,
      status: r.status,
      repaid_amount: Number(r.repaid_amount ?? 0),
      decision_remark: r.decision_remark,
      stage: stages.get(r.id) ?? null,
      created_by: r.created_by,
      created_at: r.created_at,
    })),
  );
}
