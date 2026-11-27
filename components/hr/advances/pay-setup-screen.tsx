"use client";

import type { ReactNode } from "react";
import { Tabs } from "@/components/ui/tabs";

/**
 * HR ▸ Pay ▸ Pay Setup (0936, user 2026-11-24: "like Time Off Setup there can be a
 * Pay Setup holding the master data for allowances, deductions and all"). Each tab
 * is the SAME master screen Master Data ▸ HR draws — one editor per master, never
 * a copy — so a type added here is the type payroll, Allowances & Deductions and
 * Advance Requests pick from.
 *
 * No Approval Flow tab (user 2026-11-26: "paysetup approval flow remove it"): advance
 * approvers are the HR request ladder, named once on Time Off Setup.
 */
export function PaySetupScreen({
  tab,
  allowances,
  deductions,
  advanceTypes,
}: {
  tab?: string;
  /** Allowance Types only — "Other Allowance" is not offered here (user 2026-11-26:
   *  "remove the other allowance"); a new pay head is always an Allowance. */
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
      ]}
    />
  );
}
