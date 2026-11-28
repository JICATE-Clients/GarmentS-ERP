import { requirePermission, can } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { PaySetupScreen } from "@/components/hr/advances/pay-setup-screen";
import { listAllowances } from "@/lib/masters/allowance-service";
import { AllowanceMasterScreen } from "@/components/masters/allowance-master-screen";
import { listDeductions } from "@/lib/masters/deduction-service";
import { DeductionMasterScreen } from "@/components/masters/deduction-master-screen";
import { listAdvanceLoanTypes } from "@/lib/masters/advance-loan-type-service";
import { AdvanceLoanTypeMasterScreen } from "@/components/masters/advance-loan-type-master-screen";

export const metadata = { title: "Pay Setup" };

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  await requirePermission("hr_payroll", "view");
  const [allowances, deductions, advanceTypes, mCreate, mEdit, mDelete, hEdit, hDelete] = await Promise.all([
    listAllowances(),
    listDeductions(),
    listAdvanceLoanTypes(),
    can("masters", "create"),
    can("masters", "edit"),
    can("masters", "delete"),
    can("hr_payroll", "edit"),
    can("hr_payroll", "delete"),
  ]);
  // HR's edit right maintains the pay masters here (0936); Masters' right still can.
  const perms = { canCreate: mCreate || hEdit, canEdit: mEdit || hEdit, canDelete: mDelete || hDelete };
  return (
    <div className="space-y-4">
      <PageHeader
        title="Pay Setup"
        description="Allowance, deduction and advance / loan types."
      />
      <PaySetupScreen
        tab={tab}
        allowances={<AllowanceMasterScreen rows={allowances} perms={perms} kind="Allowance" />}
        deductions={<DeductionMasterScreen rows={deductions} perms={perms} paySetup />}
        advanceTypes={<AdvanceLoanTypeMasterScreen rows={advanceTypes} perms={perms} paySetup />}
      />
    </div>
  );
}
