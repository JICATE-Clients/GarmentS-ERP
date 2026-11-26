import { redirect } from "next/navigation";

// IT Help Types is a tab of Settings > Job Types & Teams > IT (user 2026-11-26, Settings cut from 6 rows to 3).
// Old links and bookmarks open that screen.
export default function Page() {
  redirect("/resolve/setup/job-types?type=it&tab=types");
}
