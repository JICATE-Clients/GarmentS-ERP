"use client";

import type { ReactNode } from "react";
import { Tabs } from "@/components/ui/tabs";
import Link from "next/link";

/**
 * HR ▸ Pay ▸ Pay Setup (0936, user 2026-11-24: "like Time Off Setup there can be a
 * Pay Setup holding the master data for allowances, deductions and all"). Each tab
 * is the SAME master screen Master Data ▸ HR draws — one editor per master, never
 * a copy — so a type added here is the type payroll, Allowances & Deductions and
 * Advance Requests pick from.
 */
export function PaySetupScreen({
  tab,
  allowances,
  deductions,
  advanceTypes,
}: {
  tab?: string;
  allowances: ReactNode;
  deductions: ReactNode;
  advanceTypes: ReactNode;
}) {
  return (
    <Tabs
      defaultKey={tab}
      items={[
        { key: "allowances", label: "Allowance Types", content: allowances },
        { key: "deductions", label: "Deduction Types", content: deductions },
        { key: "advances", label: "Advance & Loan Types", content: advanceTypes },
        {
          key: "flow",
          label: "Approval Flow",
          content: (
            <div className="max-w-[40rem] space-y-3 rounded-xl border border-border bg-surface p-4 text-sm">
              <p>
                An advance request walks the same ladder as a leave: the <b>Department HOD</b> approves or rejects it, or
                sends it to the <b>HR Manager</b>, who may send it on to the <b>ED</b>. Whoever approves closes it.
              </p>
              <p className="text-muted-foreground">
                The HODs, HR Managers and EDs are named once, for every HR request, on Time Off Setup.
              </p>
              <Link href="/hr/time-off/setup?tab=flow" className="font-medium text-primary hover:underline">
                Set the approvers on Time Off Setup →
              </Link>
            </div>
          ),
        },
      ]}
    />
  );
}
