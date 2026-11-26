import { redirect } from "next/navigation";

// Repair Teams is a tab of Settings > Job Types & Teams > Repair (user 2026-11-26, Settings cut from 6 rows to 3).
// Old links and bookmarks open that screen.
export default function Page() {
  redirect("/resolve/setup/job-types?type=repair&tab=teams");
}
