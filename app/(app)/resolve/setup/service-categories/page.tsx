import { redirect } from "next/navigation";

// IT Help Types merged into Resolve ▸ Settings ▸ IT Desk Setup (user 2026-11-25, Settings
// cut from 9 rows to 6). Old links and bookmarks open that screen on this tab.
export default function ServiceCategoriesPage() {
  redirect("/resolve/setup/it-desk?tab=types");
}
