import { requirePermission } from "@/lib/auth/server";
import { getCurrentLocation } from "@/lib/auth/location";
import { addDays, today } from "@/lib/calendar";
import { NewRunScreen } from "../new-run-form";

export const metadata = { title: "New payroll run" };

/** New payroll run — a screen of its own, not a popup (user 2026-12-02). */
export default async function NewPayrollRunPage() {
  await requirePermission("hr_payroll", "create");
  const { location } = await getCurrentLocation();
  // Last month, in IST, decided on the server: the month a payroll is normally run for.
  const defaultMonth = addDays(`${today().slice(0, 7)}-01`, -1).slice(0, 7);
  return <NewRunScreen unitName={location?.name ?? null} defaultMonth={defaultMonth} />;
}
