import { redirect } from "next/navigation";

// Who Gets Which Job merged into Resolve ▸ Settings ▸ Repair Setup (user 2026-11-25, Settings
// cut from 9 rows to 6). Old links and bookmarks open that screen on this tab.
export default function RoutingPage() {
  redirect("/resolve/setup/repair?tab=rules");
}
