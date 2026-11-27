import { redirect } from "next/navigation";

// Repair Setup is the Repair side of Settings > Job Types & Teams (user 2026-11-26, Settings
// cut from 6 rows to 3). Old links and bookmarks open it, on the tab they named.
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  if (tab) redirect(`/resolve/setup/job-types?type=repair&tab=${encodeURIComponent(tab)}`);
  redirect("/resolve/setup/job-types?type=repair");
}
