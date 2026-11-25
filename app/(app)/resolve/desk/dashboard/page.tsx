import { redirect } from "next/navigation";

// "IT Summary" merged into Resolve ▸ See Progress ▸ Summary (user 2026-11-25).
// Old links and bookmarks open the merged screen on its IT view.
export default function DeskDashboardPage() {
  redirect("/resolve/analytics?type=it");
}
