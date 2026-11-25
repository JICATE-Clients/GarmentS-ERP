import { redirect } from "next/navigation";

// IT Reply Time merged into Resolve ▸ Settings ▸ IT Desk Setup (user 2026-11-25, Settings
// cut from 9 rows to 6). Old links and bookmarks open that screen on this tab.
export default function ServiceSlaPage() {
  redirect("/resolve/setup/it-desk?tab=reply-time");
}
