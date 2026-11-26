import { redirect } from "next/navigation";

// Complaint Types is the Complaint side of Settings > Job Types & Teams (user 2026-11-26, Settings cut from 6 rows to 3).
// Old links and bookmarks open that screen.
export default function Page() {
  redirect("/resolve/setup/job-types?type=complaint");
}
