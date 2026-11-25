import { redirect } from "next/navigation";

// Repair Teams merged into Resolve ▸ Settings ▸ Repair Setup (user 2026-11-25, Settings
// cut from 9 rows to 6). Old links and bookmarks open that screen on this tab.
export default function TeamsPage() {
  redirect("/resolve/setup/repair?tab=teams");
}
