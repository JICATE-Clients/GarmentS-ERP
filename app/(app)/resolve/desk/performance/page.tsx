import { redirect } from "next/navigation";

type Search = { from?: string; to?: string };

// "IT Staff Scores" merged into Resolve ▸ See Progress ▸ People (user
// 2026-11-25). Old links open the merged screen on its IT view, keeping a
// sent date range (`?from=&to=`).
export default async function DeskPerformancePage({ searchParams }: { searchParams: Promise<Search> }) {
  const { from, to } = await searchParams;
  if (!from && !to) redirect("/resolve/workload?type=it");
  const qs = new URLSearchParams();
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  redirect(`/resolve/workload?type=it&${qs.toString()}`);
}
