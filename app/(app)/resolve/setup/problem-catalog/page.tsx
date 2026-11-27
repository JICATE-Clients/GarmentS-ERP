import { redirect } from "next/navigation";

// Problem List is a tab of the Assist & Rules side of Settings > Job Types & Teams (user 2026-11-26).
// Old links and bookmarks open that tab.
export default function Page() {
  redirect("/resolve/setup/job-types?type=rules&tab=assist");
}
