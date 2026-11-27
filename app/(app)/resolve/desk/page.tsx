import { redirect } from "next/navigation";

// "Give Out IT Jobs" merged into Give Out Jobs (user 2026-11-25), and Give Out
// Jobs into My Jobs' "Give out" tab (user 2026-11-26). Old links and bookmarks
// open that tab on its IT side.
export default function DeskQueuePage() {
  redirect("/resolve/inbox?view=give&type=it");
}
