import "server-only";
import { notify } from "@/lib/notifications/notify";
import { createAdminClient } from "@/lib/supabase/server";
import { messageHref } from "./search";

type Due = {
  id: string;
  user_id: string;
  message_id: string | null;
  conversation_id: string | null;
  parent_id: string | null;
  remind_at: string;
  readable: boolean;
  place: string | null;
};

/**
 * Alert everyone whose Pulse reminder is due (0934, every 5 minutes).
 *
 * NO MESSAGE TEXT IN THE ALERT, the rule `notifyForMessage` records: an alert
 * row outlives the message and the reader's access to it, so it says where, and
 * the link re-checks access when it opens. A message its owner can no longer
 * read gets a line saying so and a link to their list, naming nothing.
 *
 * Keyed on the reminder AND its time, so a snoozed reminder alerts again while
 * a repeated run of the same time cannot.
 */
export async function sweepCommReminders(): Promise<{ claimed: number; sent: number; installed: boolean; error?: string }> {
  const { data, error } = await createAdminClient().rpc("comm_claim_due_reminders", { p_limit: 200 });
  if (error) {
    // The code can land before its migration: that is not a failing job.
    if (error.code === "PGRST202" || error.code === "42883") return { claimed: 0, sent: 0, installed: false };
    return { claimed: 0, sent: 0, installed: true, error: error.message };
  }
  const due = (data ?? []) as Due[];
  await Promise.all(
    due.map((r) => {
      const open = r.readable && r.message_id && r.conversation_id;
      return notify(
        "comms.reminder",
        { userIds: [r.user_id] },
        {
          title: open ? "Reminder: a message to look at" : "Reminder: this message is no longer available",
          body: open ? (r.place ?? "In Pulse") : "Open your reminders",
          href: open
            ? messageHref({ id: r.message_id!, conversation_id: r.conversation_id!, parent_id: r.parent_id })
            : "/comms/reminders",
          type: "info",
        },
        { dedupeKey: `${r.id}:${r.remind_at}`, fallbackToAdmins: false },
      );
    }),
  );
  return { claimed: due.length, sent: due.length, installed: true };
}
