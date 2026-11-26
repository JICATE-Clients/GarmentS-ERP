import { redirect } from "next/navigation";

// Problem List is a tab of Settings > Assist & Unit Rules (user 2026-11-26, Settings cut from 6 rows to 3).
// Old links and bookmarks open that screen.
export default function Page() {
  redirect("/resolve/setup/rules?tab=assist");
}
