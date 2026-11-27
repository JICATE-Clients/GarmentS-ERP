import { redirect } from "next/navigation";

// Assist & Unit Rules was removed from Settings (user 2026-11-26, option A): its tabs are the
// Assist & Rules side of Settings > Job Types & Teams. Old links open it, on the tab they named.
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  if (tab) redirect(`/resolve/setup/job-types?type=rules&tab=${encodeURIComponent(tab)}`);
  redirect("/resolve/setup/job-types?type=rules");
}
