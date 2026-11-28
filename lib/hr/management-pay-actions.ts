"use server";

import { can } from "@/lib/auth/server";
import { listPeopleCompleteness } from "@/lib/hr/completeness-service";
import { listHrBanks, type HrBank } from "@/lib/hr/hr-bank-actions";
import { listAllowances } from "@/lib/masters/allowance-service";
import { listAdjustments } from "@/lib/hr/extras-service";
import { isInactive } from "@/lib/masters/inactive";
import type { PersonCompleteness } from "@/lib/hr/completeness-types";

export type PersonPayEditor = {
  row: PersonCompleteness;
  banks: HrBank[];
  allowanceTypes: { id: string; name: string; inactive: boolean }[];
  allowances: { allowance_id: string; amount: number; rate_basis: "day" | "month" }[];
};

/**
 * ONE PERSON'S SALARY REGISTRY AND BANK DETAILS, for the pages inside a Management Staff
 * record (user 2026-11-28: "for only management staff bring them inside"). Exactly what the
 * two People screens load for their rows — the same readers — narrowed to this one person.
 * `id` null is a record not saved yet: a blank form with the same dropdown lists.
 */
export async function loadPersonPayEditor(
  kind: "staff" | "worker",
  id: string | null,
): Promise<{ ok: true; data: PersonPayEditor } | { ok: false; error: string }> {
  if (!(await can("hr_payroll", "view"))) return { ok: false, error: "Forbidden" };
  const [rows, banks, allowances, adjustments] = await Promise.all([
    id ? listPeopleCompleteness({ kind, id }) : Promise.resolve([blankRow(kind)]),
    listHrBanks(),
    listAllowances(),
    listAdjustments(),
  ]);
  const row = rows[0];
  if (!row) return { ok: false, error: "This record was not found." };
  const mine = adjustments.filter(
    (a) =>
      a.kind === "allowance" &&
      a.recurring &&
      a.status === "active" &&
      !!a.allowance_id &&
      !!id &&
      a.employee_type === kind &&
      a.employee_id === id,
  );
  return {
    ok: true,
    data: {
      row,
      banks,
      allowanceTypes: allowances.map((a) => ({ id: a.id, name: a.name, inactive: isInactive(a) })),
      allowances: mine.map((a) => ({
        allowance_id: a.allowance_id as string,
        amount: Number(a.amount),
        rate_basis: a.rate_basis === "day" ? "day" : "month",
      })),
    },
  };
}

function blankRow(kind: "staff" | "worker"): PersonCompleteness {
  return {
    id: "",
    kind,
    code: null,
    name: "",
    departmentId: null,
    isActive: true,
    statGross: 0,
    actGross: 0,
    esiStatus: null,
    pfStatus: null,
    payMode: "Bank",
    bankAccounts: 0,
    bankId: null,
    branch: null,
    acNo: null,
    ifsc: null,
    created_at: null,
    created_by: null,
    salary: {
      stat_gross: 0, stat_basic: 0, stat_da: 0, stat_hra: 0,
      act_gross: 0, act_basic: 0, act_da: 0, act_hra: 0,
      esi_status: "No", esi_no: null, esi_date_of_joining: null, esi_date_of_leaving: null, esi_dispensary: null,
      pf_status: "No", pf_no: null, pf_date_of_joining: null, pf_date_of_leaving: null,
    },
    account: { bank_type: null, bank_id: null, hr_bank_id: null, ac_type: null, ac_no: null, ifsc_code: null, branch: null },
  };
}
