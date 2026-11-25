import { redirect } from "next/navigation";

// "Give Out IT Jobs" merged into Resolve ▸ Do the Work ▸ Give Out Jobs (user
// 2026-11-25). Old links and bookmarks open the merged screen on its IT view.
export default function DeskQueuePage() {
  redirect("/resolve/triage?type=it");
}
