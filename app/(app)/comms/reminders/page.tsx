import { requirePermission } from "@/lib/auth/server";
import { getReminders, isCommsMissing } from "@/lib/comms/service";
import { CommsNotInstalled } from "@/components/comms/comms-not-installed";
import { RemindersView } from "@/components/comms/reminders-view";

/** Your message reminders (0934): due, upcoming and recently done. */
export default async function RemindersPage() {
  const user = await requirePermission("communication", "view");
  let items;
  try {
    items = await getReminders();
  } catch (e) {
    if (isCommsMissing(e)) return <CommsNotInstalled migrations={["supabase/migrations/0934_comm_reminders.sql"]} />;
    throw e;
  }
  return <RemindersView initial={items} meId={user.id} />;
}
